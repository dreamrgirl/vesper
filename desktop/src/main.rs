#![windows_subsystem = "windows"]

use std::{
    cell::{Cell, OnceCell},
    env,
    ops::Range,
    path::PathBuf,
    rc::Rc,
};
use webview2_com::{
    ContainsFullScreenElementChangedEventHandler, CreateCoreWebView2ControllerCompletedHandler,
    CreateCoreWebView2EnvironmentCompletedHandler, Microsoft::Web::WebView2::Win32::*,
    NavigationStartingEventHandler, NewWindowRequestedEventHandler, WebResourceRequestedEventHandler,
    WebMessageReceivedEventHandler, take_pwstr,
};
use windows::{
    Win32::{
        Foundation::*,
        Graphics::{Dwm::*, Gdi::*},
        System::{Com::*, LibraryLoader::GetModuleHandleW},
        UI::{HiDpi::GetDpiForSystem, Shell::*, WindowsAndMessaging::*},
    },
    core::*,
};

include!(concat!(env!("OUT_DIR"), "/assets.rs"));

/// Never reaches the network: every request to it is answered from ASSETS.
const ORIGIN: &str = "https://vesper.localhost/";

thread_local! {
    static CONTROLLER: OnceCell<ICoreWebView2Controller> = const { OnceCell::new() };
}

fn main() {
    if let Err(error) = unsafe { run() } {
        fail(error);
    }
}

fn fail(error: Error) -> ! {
    let text = format!(
        "Vesper could not start Microsoft Edge WebView2.\n\n{error}\n\nIf the WebView2 Runtime is missing, \
         get it from https://developer.microsoft.com/microsoft-edge/webview2/"
    );
    unsafe { MessageBoxW(None, &HSTRING::from(text), w!("Vesper"), MB_ICONERROR) };
    std::process::exit(1)
}

unsafe fn run() -> Result<()> {
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        let hwnd = create_window()?;

        let data = PathBuf::from(env::var_os("LOCALAPPDATA").ok_or(E_FAIL)?).join("Vesper");
        let on_environment = CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(
            move |result, environment| {
                let created = result.and_then(|_| {
                    let environment = environment.ok_or(E_POINTER)?;
                    let environment2 = environment.clone();
                    environment.CreateCoreWebView2Controller(
                        hwnd,
                        &CreateCoreWebView2ControllerCompletedHandler::create(Box::new(
                            move |result, controller| {
                                let ready = result
                                    .and_then(|_| attach(hwnd, environment2, controller.ok_or(E_POINTER)?));
                                ready.map_err(|e| fail(e))
                            },
                        )),
                    )
                });
                created.map_err(|e| fail(e))
            },
        ));
        CreateCoreWebView2EnvironmentWithOptions(
            None,
            &HSTRING::from(data.as_os_str()),
            None,
            &on_environment,
        )?;

        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        Ok(())
    }
}

unsafe fn create_window() -> Result<HWND> {
    unsafe {
        let instance = HINSTANCE::from(GetModuleHandleW(None)?);
        let class = WNDCLASSW {
            lpfnWndProc: Some(window_proc),
            hInstance: instance,
            hIcon: LoadIconW(Some(instance), PCWSTR(1 as _))?,
            hCursor: LoadCursorW(None, IDC_ARROW)?,
            hbrBackground: HBRUSH(GetStockObject(BLACK_BRUSH).0),
            lpszClassName: w!("Vesper"),
            ..Default::default()
        };
        if RegisterClassW(&class) == 0 {
            return Err(Error::from_thread());
        }

        // 1280x800 at the current scale, or most of a smaller screen, centred above the taskbar.
        let mut area = RECT::default();
        SystemParametersInfoW(SPI_GETWORKAREA, 0, Some(&raw mut area as _), Default::default())?;
        let (area_w, area_h) = (area.right - area.left, area.bottom - area.top);
        let dpi = GetDpiForSystem() as i32;
        let width = (1280 * dpi / 96).min(area_w * 9 / 10);
        let height = (800 * dpi / 96).min(area_h * 9 / 10);
        let hwnd = CreateWindowExW(
            Default::default(),
            class.lpszClassName,
            w!("Vesper"),
            WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
            area.left + (area_w - width) / 2,
            area.top + (area_h - height) / 2,
            width,
            height,
            None,
            None,
            Some(instance),
            None,
        )?;

        // Black title bar with light text. Windows 10 lacks the caption colour, which is fine.
        let (dark, black) = (TRUE, COLORREF(0));
        let _ = DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, &raw const dark as _, 4);
        let _ = DwmSetWindowAttribute(hwnd, DWMWA_CAPTION_COLOR, &raw const black as _, 4);
        let _ = ShowWindow(hwnd, SW_SHOWDEFAULT);
        Ok(hwnd)
    }
}

extern "system" fn window_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    unsafe {
        let controller = CONTROLLER.with(|c| c.get().cloned());
        match (msg, controller) {
            (WM_SIZE, Some(controller)) if wparam.0 != SIZE_MINIMIZED as usize => {
                let _ = controller.SetBounds(client_rect(hwnd));
            }
            (WM_MOVE, Some(controller)) => {
                let _ = controller.NotifyParentWindowPositionChanged();
            }
            (WM_SETFOCUS, Some(controller)) => {
                let _ = controller.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
            }
            (WM_DPICHANGED, _) => {
                let r = *(lparam.0 as *const RECT);
                let (w, h) = (r.right - r.left, r.bottom - r.top);
                let _ = SetWindowPos(hwnd, None, r.left, r.top, w, h, SWP_NOZORDER | SWP_NOACTIVATE);
            }
            (WM_DESTROY, controller) => {
                if let Some(controller) = controller {
                    let _ = controller.Close();
                }
                PostQuitMessage(0);
            }
            _ => return DefWindowProcW(hwnd, msg, wparam, lparam),
        }
        LRESULT(0)
    }
}

unsafe fn client_rect(hwnd: HWND) -> RECT {
    let mut rect = RECT::default();
    let _ = unsafe { GetClientRect(hwnd, &mut rect) };
    rect
}

unsafe fn attach(
    hwnd: HWND,
    environment: ICoreWebView2Environment,
    controller: ICoreWebView2Controller,
) -> Result<()> {
    unsafe {
        controller
            .cast::<ICoreWebView2Controller2>()?
            .SetDefaultBackgroundColor(COREWEBVIEW2_COLOR { A: 255, R: 0, G: 0, B: 0 })?;
        controller.SetBounds(client_rect(hwnd))?;

        let webview = controller.CoreWebView2()?;
        let settings = webview.Settings()?;
        settings.SetAreDevToolsEnabled(cfg!(debug_assertions))?;
        settings.SetAreDefaultContextMenusEnabled(false)?;
        settings.SetIsStatusBarEnabled(false)?;

        let mut token = 0;
        // Intercept only our embedded assets. WebView2 handles fetch, XHR,
        // video ranges, manifests and segments for the configured API directly.
        webview.AddWebResourceRequestedFilter(
            &HSTRING::from(format!("{ORIGIN}*")),
            COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
        )?;
        webview.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                respond(&environment, &args.ok_or(E_POINTER)?)
            })),
            &mut token,
        )?;

        // The desktop player can switch the Win32 window directly. WebView2 can
        // deny a DOM fullscreen request when the host hasn't received focus yet.
        let placement = Rc::new(Cell::new(WINDOWPLACEMENT::default()));
        let window_state = Rc::clone(&placement);
        settings.SetIsWebMessageEnabled(true)?;
        webview.add_WebMessageReceived(
            &WebMessageReceivedEventHandler::create(Box::new(move |sender, args| {
                let args = args.ok_or(E_POINTER)?;
                let mut source = PWSTR::null();
                args.Source(&mut source)?;
                let source = take_pwstr(source);
                if source.split('#').next() != Some(ORIGIN) {
                    return Ok(());
                }
                let mut message = PWSTR::null();
                if args.TryGetWebMessageAsString(&mut message).is_err() {
                    return Ok(());
                }
                let on = match take_pwstr(message).as_str() {
                    "vesper:enter" => true,
                    "vesper:leave" => false,
                    _ => return Ok(()),
                };
                let result = match set_fullscreen(hwnd, on, &window_state) {
                    Ok(()) if on => w!("vesper:full"),
                    Ok(()) => w!("vesper:window"),
                    Err(_) => w!("vesper:failed"),
                };
                sender.ok_or(E_POINTER)?.PostWebMessageAsString(result)
            })),
            &mut token,
        )?;
        webview.add_ContainsFullScreenElementChanged(
            &ContainsFullScreenElementChangedEventHandler::create(Box::new(move |webview, _| {
                let mut on = FALSE;
                webview.ok_or(E_POINTER)?.ContainsFullScreenElement(&mut on)?;
                set_fullscreen(hwnd, on.as_bool(), &placement)
            })),
            &mut token,
        )?;

        // Top-level navigation is separate from subresource loading. Keep the
        // page and native bridge on our own origin while allowing API traffic.
        webview.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(|_, args| {
                let args = args.ok_or(E_POINTER)?;
                let mut uri = PWSTR::null();
                args.Uri(&mut uri)?;
                let uri = take_pwstr(uri);
                if !uri.starts_with(ORIGIN) && !uri.starts_with(&format!("blob:{ORIGIN}")) {
                    args.SetCancel(true)?;
                    open_in_browser(&uri);
                }
                Ok(())
            })),
            &mut token,
        )?;
        webview.add_NewWindowRequested(
            &NewWindowRequestedEventHandler::create(Box::new(|_, args| {
                let args = args.ok_or(E_POINTER)?;
                args.SetHandled(true)?;
                let mut uri = PWSTR::null();
                args.Uri(&mut uri)?;
                open_in_browser(&take_pwstr(uri));
                Ok(())
            })),
            &mut token,
        )?;

        webview.Navigate(&HSTRING::from(ORIGIN))?;
        let _ = controller.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        CONTROLLER.with(|c| c.set(controller)).map_err(|_| E_UNEXPECTED.into())
    }
}

unsafe fn open_in_browser(uri: &str) {
    // Only web links: ShellExecute would also run local programs.
    if uri.starts_with("https://") || uri.starts_with("http://") {
        unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(uri), None, None, SW_SHOWNORMAL) };
    }
}

unsafe fn set_fullscreen(hwnd: HWND, on: bool, saved: &Cell<WINDOWPLACEMENT>) -> Result<()> {
    unsafe {
        let style = WINDOW_STYLE(GetWindowLongPtrW(hwnd, GWL_STYLE) as u32);
        if on == ((style & WS_OVERLAPPEDWINDOW).0 == 0) {
            return Ok(());
        }
        if on {
            let mut placement =
                WINDOWPLACEMENT { length: size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
            GetWindowPlacement(hwnd, &mut placement)?;
            saved.set(placement);
            let mut monitor = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
            GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut monitor).ok()?;
            let r = monitor.rcMonitor;
            SetWindowLongPtrW(hwnd, GWL_STYLE, (style & !WS_OVERLAPPEDWINDOW).0 as isize);
            SetWindowPos(
                hwnd,
                Some(HWND_TOP),
                r.left,
                r.top,
                r.right - r.left,
                r.bottom - r.top,
                SWP_FRAMECHANGED,
            )
        } else {
            SetWindowLongPtrW(hwnd, GWL_STYLE, (style | WS_OVERLAPPEDWINDOW).0 as isize);
            SetWindowPlacement(hwnd, &saved.get())?;
            let keep = SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED;
            SetWindowPos(hwnd, None, 0, 0, 0, 0, keep)
        }
    }
}

fn embedded_path(uri: &str) -> Option<&str> {
    let path = uri.strip_prefix(ORIGIN)?.split(['?', '#']).next()?;
    Some(if path.is_empty() { "index.html" } else { path })
}

unsafe fn respond(
    environment: &ICoreWebView2Environment,
    args: &ICoreWebView2WebResourceRequestedEventArgs,
) -> Result<()> {
    unsafe {
        let request = args.Request()?;
        let mut uri = PWSTR::null();
        request.Uri(&mut uri)?;
        let uri = take_pwstr(uri);
        // Leave other origins untouched even if a future filter is broadened.
        let Some(path) = embedded_path(&uri) else { return Ok(()) };

        let Some((_, body)) = ASSETS.iter().find(|(name, _)| *name == path) else {
            let missing = environment.CreateWebResourceResponse(None, 404, w!("Not Found"), None)?;
            return args.SetResponse(&missing);
        };
        // no-store: the files are already in memory, and a cached copy would outlive an app update.
        let mut headers = format!(
            "Content-Type: {}\r\nCache-Control: no-store\r\nAccept-Ranges: bytes\r\n",
            content_type(path)
        );
        // Media elements need ranges to seek.
        let mut range = PWSTR::null();
        let _ = request.Headers()?.GetHeader(w!("Range"), &mut range);
        let (status, reason, body) = match parse_range(&take_pwstr(range), body.len()) {
            Some(range) => {
                headers += &format!(
                    "Content-Range: bytes {}-{}/{}\r\n",
                    range.start,
                    range.end - 1,
                    body.len()
                );
                (206, w!("Partial Content"), &body[range])
            }
            None => (200, w!("OK"), *body),
        };
        headers += &format!("Content-Length: {}", body.len());
        let stream = SHCreateMemStream(Some(body));
        args.SetResponse(&environment.CreateWebResourceResponse(
            stream.as_ref(),
            status,
            reason,
            &HSTRING::from(headers),
        )?)
    }
}

/// A single satisfiable byte range; anything else is answered with the whole file, as HTTP allows.
fn parse_range(header: &str, len: usize) -> Option<Range<usize>> {
    let (first, last) = header.strip_prefix("bytes=")?.split_once('-')?;
    let range = if first.is_empty() {
        len.saturating_sub(last.parse().ok()?)..len
    } else {
        let end = if last.is_empty() { len } else { last.parse::<usize>().ok()?.saturating_add(1) };
        first.parse().ok()?..end.min(len)
    };
    (!range.is_empty()).then_some(range)
}

fn content_type(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "webmanifest" => "application/manifest+json",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "bin" => "application/octet-stream",
        "webm" => "video/webm",
        "mp4" => "video/mp4",
        "mp3" => "audio/mpeg",
        "vtt" => "text/vtt; charset=utf-8",
        "txt" => "text/plain; charset=utf-8",
        "wasm" => "application/wasm",
        _ => "application/octet-stream",
    }
}

#[test]
fn only_embedded_assets_are_intercepted() {
    assert_eq!(embedded_path("https://vesper.localhost/#series"), Some("index.html"));
    assert_eq!(embedded_path("https://vesper.localhost/engines/hls.bin"), Some("engines/hls.bin"));
    for uri in [
        "http://localhost:8787/api/home", "http://localhost:8787/api/proxy?url=abc",
        "http://localhost:8787/dash/test/index.mpd", "http://localhost:8787/api/sub?x",
        "http://127.0.0.1:8787/api/resolve", "https://image.tmdb.org/t/p/w500/test.jpg",
    ] { assert_eq!(embedded_path(uri), None); }
}

#[test]
fn ranges() {
    assert_eq!(parse_range("bytes=0-", 10), Some(0..10));
    assert_eq!(parse_range("bytes=2-4", 10), Some(2..5));
    assert_eq!(parse_range("bytes=8-99", 10), Some(8..10));
    assert_eq!(parse_range("bytes=-3", 10), Some(7..10));
    assert_eq!(parse_range("bytes=-99", 10), Some(0..10));
    for bad in ["", "bytes=10-", "bytes=5-2", "bytes=-0", "bytes=0-1,4-5", "items=0-1"] {
        assert_eq!(parse_range(bad, 10), None, "{bad}");
    }
    assert_eq!(parse_range("bytes=0-", 0), None);
}
