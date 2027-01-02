# Vesper

The website is the static client in `src/` (built to `dist/`); the streaming API lives in
`server/` and runs on Node 22+.

```bash
npm ci && npm run build:web        # site  -> dist/
cd server && npm ci && npm start   # api   -> http://localhost:8787 (serves dist/ too)
```

The API needs outbound network access. VidRock and VidLink run first. With a supported browser on the server, iMovies, Cinejoy, Movy, Kaizoku, VidFast, Videasy, VixSrc, VidSpark and RiveStream can add sources while you watch. The optional VidCore check can also fill HD gaps. The **Audio & servers** menu reports progress and lists playable results. Availability depends on the title and the server’s network.

Open **Anime** to browse Japanese-language animation. Switch between **Series** and **Movies** or choose **Load more**. The section uses the server’s `/api/anime` endpoint. Watch history, My List and party invites use the same title IDs as the rest of the catalogue.

Hosting: `.github/workflows/pages.yml` publishes `dist/` to GitHub Pages; set the repo
variable `API_BASE_URL` to the public API origin before the build. `render.yaml` deploys
`server/` as a free Render web service (health check `/api/health`).


A streaming and local video player for Windows and the browser. Both clients use the same catalogue, controls and subtitles. Click **Ready to watch**, then click a title to play or resume it.

## Start watching

- **Windows x64** — Run [Vesper.exe](release/Vesper.exe) with [WebView2Loader.dll](release/WebView2Loader.dll) beside it. To move both files to another PC, extract the [Windows ZIP](release/Vesper-Windows-x64.zip) first. The unsigned Rust app uses the installed Microsoft Edge WebView2 runtime.
- **Browser** — Open [Vesper.html](release/Vesper.html) in current Chrome or Edge. It contains the interface, font and both playback engines. No local web server is required for this file.

The [hosted site](https://dreamrgirl.github.io/vesper/) and Windows package use the public Vesper API by default. An unconfigured development build uses `http://localhost:8787`. The client does not install or start the service. If it is unavailable, use **Retry**, choose **Connection settings**, or open a local file. A browser may ask for permission to connect to the local network.

If an older Windows installation reports `localhost:8787`, reopen the updated app. When that old default refuses the connection, the app tries the packaged service and saves the change only after the catalogue loads. A working local server or a deliberate local selection is preserved. You can also select **Use default server** on the error screen. This keeps your separate party server and watch history.

**Connection settings** is also at the bottom of each catalogue page. Enter a trusted HTTP or HTTPS base URL without the `/api` suffix. A path prefix is supported. Save to reload. Clear the field to restore the build default. Browser and desktop settings are separate. For a hosted build, set `VITE_API_BASE_URL` before building. The runtime setting takes precedence.

### Your name on the hosted site

Enter a name or nickname once per browser. Use **Change name** on the opening screen to edit it. The Windows player and the downloaded HTML file skip this step.

While you use the site, the owner can see your chosen name, activity and current catalogue title in a separate Windows tool. Local files and pasted links appear as **Private video**. The live list has no viewing history. Watch progress and My List stay in this browser. Sharing a nickname does not share access to either.

## Open a stream in the browser

Choose **Open stream** in the header, or tap the chain icon on a phone. Paste an authorized direct HTTPS link ending in `.m3u8`, `.mpd` or `.mp4`, then choose **Play**. Signed query parameters are supported. You can also paste the link into Search to open the same form.

Vesper plays the link directly on your device. It stays out of Vesper’s catalogue, watch history and party invites. The media host sees your request. If the link expires, use **Open another link**. Leave any active party before opening a private stream.

HLS and DASH start in **Auto**. A single MP4 plays at its own resolution. Adaptive playback needs browser support and the video host must allow browser access to playlists and segments. A link to a provider’s web player, including a VidFast embed, won’t work.

## Watch together

1. Select **Watch party** in the header or the people icon in a streaming video. Choose **Start a party**. Starting from a video pauses it while friends join.
2. Select the code to copy it, or use **Copy link**. Anyone with the invite can join without an account. Share it privately.
3. Open the link and select **Join watch party**. In the Windows app, paste either the code or the entire link into **Watch party** and select **Join**.
4. The host chooses the title, episode and speed. Anyone in the room can play, pause, skip ten seconds or drag the timeline for everyone. If a browser blocks autoplay, tap Play once on that device.

Windows and browser users can host each other. Each viewer plays a separate stream and can choose their own server, sound, picture settings and captions. Different cuts can have different timing. Choose the same version for the closest sync. Local files stay on the device and are excluded from rooms.

Deploy the updated server and refresh both players to enable shared controls. Rooms with an older host or server keep host controls. Older guests can follow the room and pause locally. A stalled player never sends a pause command on behalf of a guest.

The host can return to browse to choose another title. **End party** closes the room. A guest can **Leave party** to keep watching alone. After a short network interruption Vesper tries to reconnect automatically. After a reload select **Rejoin party** within 45 seconds. The default room holds eight people including the host and expires after 12 hours. A server restart ends active rooms.

For a local Windows video service, set **API base URL** to its address and keep **Watch party server** on the same public service as your friends. The packaged clients already default to the shared room server. Do not expose a private PC service or put credentials in an invite.

### Talk during a party

Use **Join call** in the room, on the homepage or in the player. Choose **Listen only** to hear others without sharing a device. Full mic is the lobby default when you opt in. Movies start in push-to-talk mode. Hold the mic or **V** to speak, then release to mute. Use the small arrow to change modes or leave the call. Tap the camera separately to show your video.

By default, muting releases the microphone. If your audio changes each time you speak, open the mic arrow and enable **Steady audio**. After you speak, Vesper keeps the mic track ready and sends silence when muted. The microphone indicator and lower-quality call audio can stay active. Switch it off or leave the call to release a muted mic.

Drag the camera button or a video bubble to move the controls. Slide them to either edge to tuck them away, then hover over or tap the arrow to reopen. The controls fade after ten seconds. Tucking them away keeps the call running. Guests in a call can browse and use **Back to video** to catch up.

While watching with a camera on, open the arrow beside the mic and choose **Pin above movie** or **Pin beside movie**. Vesper fits the cameras into the available black bars and shifts the picture only as far as needed to keep the entire frame at the same size. On a wide screen, use **Camera appearance → Corner** to choose the left or right side. The cameras resize as you rotate. If there is too little space or you select **Fill**, the bubbles return until pinning fits again. **Unpin cameras** restores the floating layout. This choice lasts for your call and only affects your screen.

Calls prefer direct WebRTC connections. Only share invites with people you trust. For networks that block direct calls, the party server supports [Turnix, Cloudflare TURN or self-hosted coturn](docs/watch-party-calls.md#network-configuration). See [call controls, hosting and performance](docs/watch-party-calls.md).

## Watch and switch

The [Home screen](docs/screens/home.jpg), [Series page](docs/screens/series.jpg), [episode picker](docs/screens/details.jpg) and [mobile view](docs/screens/mobile-home.jpg) show metadata from the live API. The [server](docs/screens/desktop-audio.png), [quality](docs/screens/desktop-quality.png) and [subtitle](docs/screens/desktop-subtitles.png) controls are shown with a synthetic test stream.

- **Home**, **Movies**, **Series** and **Search** use the configured service. Browse pages support **Load more**. The film and series databases can use the same numeric TMDB id without sharing watch progress. Saved cards stay in My List and Continue Watching even when they leave the Home feed.
- **Play** starts the highest-resolution original audio source available. **More Info** shows details and the episode picker. **Next episode** crosses seasons. Turn on autoplay in **Episodes** if you want it. Autoplay starts off.
- **Audio & servers** shows the title’s original language first, with other languages, provider names and resolutions below it. The player checks spoken-language labels in the provider results and adaptive streams. If no source confirms the original, choose a track to begin. Changing quality or retrying another server keeps the same language. A deliberate choice carries over to the next episode when available.
- Playback stays in Vesper. A compatible VidFast or other provider stream uses the same captions, sound boost and watch-party controls. If a provider supplies only a web player or refuses access, Vesper keeps checking other sources. **Audio & servers** shows the failure reason when the API has one.
- The top bar has separate **Dialogue** and **Volume** buttons. On small screens, look for a speech bubble with sound waves and a speaker with a plus sign. Both are also in **Audio & servers**. Pick **Off**, **Medium** or **High** independently. Press **B** to toggle Dialogue. Vesper saves both settings on this device.
- Dialogue brings forward sounds common to both channels in the speech range. Volume lifts quieter sounds. A compressor and soft limiter control loud peaks. Other sounds in the speech range can get louder too. Native-only streams and [cross-origin files without permission](https://www.w3.org/TR/webaudio-1.0/#MediaElementAudioSourceNode-security) keep normal audio and show when the boosters are unavailable.
- **Video quality** defaults to **Best available** within the selected language. A 720p original takes priority over a 1080p dub. Press **Q** to check the picture the device receives. A 1920 × 800 cinema crop reads **1080p [Widescreen]** and plays at its original shape. Provider labels such as **Up to 1080p** are estimates.
- For comparable streams with the same resolution, **Best available** prefers the higher bitrate. It can move to a lighter version at that resolution if downloads fall behind. **Segment** estimates the bitrate of the chunk being played from its bytes and duration. This can include audio and container data. It measures the encode, separately from network speed.
- Under **Video quality → On-device upscaling**, try **Natural** first. **Sharp** adds more edge contrast. The WebGL 2 renderer resizes each frame up to 2× on each axis, within the display size and a 3.7 megapixel budget. It preserves the original aspect ratio. The output size appears separately from the decoded resolution. Processing runs locally, can increase battery use and cannot restore detail missing from the source. It starts off and returns to the original picture if processing is unavailable or frames start dropping.
- **Auto** follows available bandwidth on adaptive streams. It steps down when playback is at risk and returns to 1080p or higher when the connection recovers. A quality change can take a few segments to appear. The quality menu shows the current resolution. A single file only has one resolution.
- **1080p minimum** enforces the HD floor for the current video. If no source in that language qualifies, choose **Allow lower quality** to continue. Switching keeps the current time, pause state, playback rate and captions. Local files always open at their original resolution.
- **Subtitles** lists tracks by language and provider. Choose one or load a local SRT or WebVTT file. The player keeps the selected language and provider for the next episode when available. Text is bold white with a dark edge. Use the size controls and shift timing in 0.25-second steps. Select the timing value to reset.
- **Open file** or drag a movie or several episodes onto the app. Select files named like `Harbour.S01E02.Low.Tide.mp4` or `Harbour.1x03.webm` to group them. Select matching subtitles with each file, for example `Harbour.S01E02.Low.Tide.en.srt`. Subtitle files up to 10 MiB in UTF-8 or BOM-marked UTF-16 are supported.

### Fullscreen on phones

Tap the picture to reveal the controls, then tap the corners at the bottom right. Vesper requests landscape for wide videos where the phone allows it. In landscape, **Fill** crops the edges to fill the display and **Fit** restores the whole picture. The choice carries over to the next episode until you leave fullscreen.

On iPhones where Safari only supports video fullscreen, a party or active upscaling gives you two options. **Video full screen** uses the system player with the selected subtitles and timing adjustment. Vesper buttons and camera bubbles disappear until you exit. Your microphone and camera can stay on. **Vesper landscape** turns the page sideways and retains the controls, but Safari’s bars can remain visible.

To keep the Vesper controls without Safari’s address bar, open Vesper in Safari, tap **Share → Add to Home Screen**, enable **Open as Web App** if shown, then tap **Add**. Launch from the Vesper icon and enter the party code there. The system status area may still appear.

## Shortcuts

| Keys | Action |
| --- | --- |
| Enter or Space | Enter Vesper, play or pause |
| Ctrl+O | Choose files |
| / | Search |
| Left / Right or J / L | Skip 10 seconds |
| Up / Down or M | Adjust volume or mute |
| A / Q | Audio and servers / Video quality |
| B | Toggle dialogue boost |
| C | Toggle captions or open the subtitle controls |
| E / N | Episodes / Next episode |
| F or double-click | Fullscreen |
| P | Picture in picture, when available |
| 0–9, Home, End | Jump to a fraction, the beginning or the end |
| ? | Show player shortcuts |
| Esc | Close a menu, exit fullscreen or go back |

## Data and compatibility

The configured server receives browse, search, title, episode, resolve and caption requests. Artwork loads from TMDB. Playback uses the returned `play_url` and caption `url`. Signed stream and subtitle URLs are kept in memory. Vesper stores preferences, minimal saved-card metadata and typed playback positions locally. Local videos and subtitles are never uploaded. Reopen local files after restarting to use saved positions. Private browsing or disabled local storage can limit persistence.

Available sources, subtitles and stream formats depend on your backend and the codecs available on the device. The client handles HLS, DASH and direct browser-playable files. Some browsers may require a second Play gesture or omit custom captions in picture in picture.

## Development

Use Node.js 22.18+ or 24+, npm and a current browser. The test suite also uses FFmpeg. The release files do not require Node or FFmpeg.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run build
npm.cmd test
```

Use `npm.cmd run dev` to edit the interface. A build writes a static website to `dist` and a portable browser document to `release`. For Windows, see the [Rust build guide](desktop/README.md). The [API integration notes](API.md), [test guide](tests/README.md) and [layout research](LAYOUT.md) describe the implementation and checks.

The client includes [DM Sans](public/OFL.txt), [hls.js](https://github.com/video-dev/hls.js) and [dash.js](https://github.com/Dash-Industry-Forum/dash.js). The build includes the font and engine notices. This product uses the TMDB API but is not endorsed or certified by TMDB.
