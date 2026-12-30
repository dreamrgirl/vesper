using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Shapes;
using System.Windows.Threading;
using Path = System.IO.Path;

namespace Vesper {
    public class Viewer {
        public string name { get; set; }
        public string state { get; set; }
        public string title { get; set; }
        public int secondsAgo { get; set; }
        public string Label { get; set; }
        public string Media { get { return String.IsNullOrWhiteSpace(title) ? "—" : title; } }
        public string Status { get {
            switch (state) {
                case "playing": return "Watching";
                case "paused": return "Paused";
                case "loading": return "Loading";
                default: return "Browsing";
            }
        } }
        public string Dot { get {
            switch (state) {
                case "playing": return "#69DEAE";
                case "paused": return "#F1BA68";
                case "loading": return "#91BBFF";
                default: return "#A3A3B1";
            }
        } }
        public string Age { get { return secondsAgo < 3 ? "Now" : secondsAgo + "s ago"; } }
    }

    public class Report {
        public int watching { get; set; }
        public int online { get; set; }
        public List<Viewer> viewers { get; set; }
    }

    public class Reader {
        // No endpoint override, credentials in arguments, cookies or redirect to another host.
        const string Endpoint = "https://vesper-api-mpyv.onrender.com/api/owner/viewers";
        readonly HttpClient client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false }) {
            Timeout = TimeSpan.FromSeconds(35), MaxResponseContentBufferSize = 2 * 1024 * 1024
        };
        Window window;
        readonly DispatcherTimer timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(15) };
        bool busy;
        T Find<T>(string id) where T : class { return (T)window.FindName(id); }

        static string Credential() {
            string file = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                       "Vesper","Owner","viewers.dat");
            if (!File.Exists(file)) throw new FileNotFoundException();
            byte[] data = ProtectedData.Unprotect(File.ReadAllBytes(file),null,DataProtectionScope.CurrentUser);
            try {
                if (data.Length != 32) throw new CryptographicException();
                return BitConverter.ToString(data).Replace("-","").ToLowerInvariant();
            } finally { Array.Clear(data,0,data.Length); }
        }

        async Task<Report> Fetch() {
            using (var request = new HttpRequestMessage(HttpMethod.Get,Endpoint)) {
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer",Credential());
                using (var response = await client.SendAsync(request).ConfigureAwait(false)) {
                    if (response.StatusCode == HttpStatusCode.NotFound || response.StatusCode == HttpStatusCode.Unauthorized)
                        throw new UnauthorizedAccessException();
                    response.EnsureSuccessStatusCode();
                    string body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                    var report = new JavaScriptSerializer().Deserialize<Report>(body);
                    if (report == null || report.viewers == null || report.online != report.viewers.Count)
                        throw new InvalidDataException();
                    return report;
                }
            }
        }

        void Display(Report report, string error = null) {
            var list = Find<ItemsControl>("Viewers");
            var message = Find<TextBlock>("Message");
            Find<Ellipse>("Light").Fill = report == null ? Brushes.SandyBrown : Brushes.MediumAquamarine;
            Find<TextBlock>("Updated").Text = report == null ? "Disconnected" : "Updated " + DateTime.Now.ToString("HH:mm:ss");
            if (report == null) {
                foreach (var name in new [] {"Watching","Online","Paused","Browsing"}) Find<TextBlock>(name).Text = "–";
                list.ItemsSource = null;
                message.Text = error;
                message.Visibility = Visibility.Visible;
                return;
            }
            Find<TextBlock>("Watching").Text = report.watching.ToString();
            Find<TextBlock>("Online").Text = report.online.ToString();
            Find<TextBlock>("Paused").Text = report.viewers.Count(v => v.state == "paused").ToString();
            Find<TextBlock>("Browsing").Text = report.viewers.Count(v => v.state == "browsing").ToString();
            foreach (var group in report.viewers.GroupBy(v => v.name,StringComparer.OrdinalIgnoreCase)) {
                int number = 0, count = group.Count();
                foreach (var v in group) v.Label = v.name + (count > 1 ? "  ·  " + (++number) + "/" + count : "");
            }
            var scroll = Find<ScrollViewer>("Scroll");
            double offset = scroll.VerticalOffset;
            list.ItemsSource = report.viewers;
            scroll.ScrollToVerticalOffset(offset);
            message.Text = "No viewers online";
            message.Visibility = report.online == 0 ? Visibility.Visible : Visibility.Collapsed;
        }

        async void Refresh() {
            if (busy || window.WindowState == WindowState.Minimized || !window.IsVisible) return;
            busy = true;
            Find<Button>("Refresh").IsEnabled = false;
            try { Display(await Fetch()); }
            catch (FileNotFoundException) { Display(null,"This Windows account has no viewer access."); }
            catch (CryptographicException) { Display(null,"Open this tool on the Windows account that registered it."); }
            catch (UnauthorizedAccessException) { Display(null,"This Windows account is not authorized, or the server update is still pending."); }
            catch (Exception) { Display(null,"Can’t reach Vesper. Retrying automatically…"); }
            finally { busy = false; Find<Button>("Refresh").IsEnabled = true; }
        }

        [DllImport("dwmapi.dll")]
        static extern int DwmSetWindowAttribute(IntPtr handle, int attribute, ref int value, int size);

        void CreateWindow() {
            using (var input = Assembly.GetExecutingAssembly().GetManifestResourceStream("Viewers.xaml"))
                window = (Window)XamlReader.Load(input);
            window.SourceInitialized += (s,e) => {
                int dark = 1;
                DwmSetWindowAttribute(new WindowInteropHelper(window).Handle,20,ref dark,4);
            };
            Find<Button>("Refresh").Click += (s,e) => Refresh();
            window.Loaded += (s,e) => { Refresh(); timer.Start(); };
            window.StateChanged += (s,e) => Refresh();
            timer.Tick += (s,e) => Refresh();
            window.Closed += (s,e) => { timer.Stop(); client.Dispose(); };
        }

        [STAThread]
        public static int Main(string[] args) {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            var reader = new Reader();
            if (args.Length == 1 && args[0] == "--check") {
                try { reader.Fetch().GetAwaiter().GetResult(); return 0; }
                catch (FileNotFoundException) { return 2; }
                catch (UnauthorizedAccessException) { return 3; }
                catch (Exception) { return 4; }
            }
            var app = new Application();
            reader.CreateWindow();
#if VERIFY
            // Test build only. No account credentials or network traffic.
            var sample = new Report { watching = 2, online = 4, viewers = new List<Viewer> {
                new Viewer { name="Arun",state="playing",title="The Quiet Moon · S1 E3",secondsAgo=1 },
                new Viewer { name="Arun",state="browsing",secondsAgo=13 },
                new Viewer { name="Meera",state="paused",title="Private video",secondsAgo=4 },
                new Viewer { name="Sam",state="playing",title="Beyond the Coast",secondsAgo=17 },
            }};
            reader.Display(sample);
            var root = (FrameworkElement)reader.window.Content;
            root.Measure(new Size(810,460));
            root.Arrange(new Rect(0,0,810,460));
            root.UpdateLayout();
            var bitmap = new System.Windows.Media.Imaging.RenderTargetBitmap(810,460,96,96,PixelFormats.Pbgra32);
            bitmap.Render(root);
            var encoder = new System.Windows.Media.Imaging.PngBitmapEncoder();
            encoder.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(bitmap));
            using (var output = File.Create(args[0])) encoder.Save(output);
            return 0;
#else
            return app.Run(reader.window);
#endif
        }
    }
}
