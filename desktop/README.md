# Vesper for Windows

The Rust host embeds the static web build and uses the existing Microsoft Edge WebView2 runtime. The default x64 package consists of `Vesper.exe` and `WebView2Loader.dll`. Extract the [ZIP](../release/Vesper-Windows-x64.zip) and leave the files together. Running Vesper requires no compiler, Node installation or installer.

## Build the Windows ZIP

The default build uses a project-local Rust GNU toolchain. Run these commands from the Vesper project root in Windows PowerShell with a current Windows tar, curl and Node.js 22.18+ or 24+.

```powershell
npm.cmd ci --ignore-scripts
powershell.exe -NoProfile -ExecutionPolicy Bypass -File desktop\setup-gnu.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\package.ps1
```

The setup script downloads a pinned Rust toolchain, GNU binutils and the required build libraries. It verifies SHA-256 digests and extracts them under `desktop\.gnu`. An initial build also fetches the locked Cargo dependencies. The package script builds the web client, runs the Rust tests, copies the executable and matching loader into `release`, creates the ZIP and checks the embedded files. Close Vesper before overwriting a running executable. The temporary `desktop\.gnu` and `desktop\target` folders may be removed afterward.

For a native rebuild only, run the following after `npm.cmd run build`.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File desktop\build.ps1 -Test
```

This writes the desktop files under `desktop`. The script accepts `-Dist <folder>` for a different web build. The GNU target uses the x64 loader distributed by the locked `webview2-com-sys` crate. Cargo build dependencies and build tools are excluded from the package.

## Optional MSVC build

The earlier static-loader build is available with `desktop\build.ps1 -Toolchain msvc`. If you choose that toolchain, read the [Microsoft Build Tools license](https://go.microsoft.com/fwlink/?LinkId=2086102) before running `desktop\setup.ps1`. The setup script requires the explicit switch `-AcceptMicrosoftBuildToolsLicense`. The default GNU build does not run that setup script.

## Networking

- The Rust resource handler intercepts the app's own embedded assets at `https://vesper.localhost/`. Other requests continue through WebView2. The package script sets the public API and website for invites. Override `VITE_API_BASE_URL`, `VITE_PARTY_BASE_URL` and `VITE_SITE_URL` before packaging to use another deployment.
- In **Connection settings**, select a local API such as `http://localhost:8787` to resolve video on this PC and keep a public **Watch party server** for joining from a browser. The default package uses the same room service as GitHub Pages.
- The navigation and native window-message checks keep the app page on its embedded origin. They are separate from API fetches, TMDB images and media requests. This allows the API base to be configured without giving a remote web page access to native fullscreen controls.
- The embedded files use URL-safe paths. The build rejects unsupported file names. Unknown embedded resources return HTTP 404.
- The app stores WebView2 state under `%LOCALAPPDATA%\Vesper`. The smoke test has its own temporary profile.
