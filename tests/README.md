# Verification

Use Node.js 22.18+ or 24+, installed Chrome or Edge, and FFmpeg with H.264, AAC, VP9 and Opus encoders. The release files need none of the development tools.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run build
npm.cmd test
npm.cmd ci --prefix server --ignore-scripts
npm.cmd test --prefix server
```

The suite builds a synthetic moving video with quiet noise in `.dev/media`. It creates an HLS master, a DASH manifest, two resolutions, progressive MP4 and WebM files. A temporary HTTP service on a random loopback port responds with the API contract, generated media, byte ranges and subtitle samples. Catalogue artwork is stubbed for repeatable browser tests. No commercial films or external provider streams are used.

[Streaming tests](streaming.spec.mjs) check decoded video height, play position, pause state, speed, source selection, retries, failures, stale responses, server and subtitle preference across episodes, saved cards and settings. The other browser checks cover browsing, keyboard shortcuts, local files, accessibility, phone controls and subtitle placement. Use `npm.cmd run test:unit` to run domain tests alone. Set `$env:BROWSER='msedge'` for Edge.

## Live catalogue and native app

`npm.cmd run test:live` checks metadata and TMDB images from the configured service. It opens Home, Browse, More Info, a season and Search. It does not request a film stream. Set `$env:VESPER_LIVE_SHOTS='1'` beforehand to capture the pages under `.dev/captures`.

After [building the Windows package](../desktop/README.md), use the following commands to test the actual release with its own temporary user profile.

```powershell
node tests/fixtures.mjs
$env:VESPER_LIVE_API='1'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tests\windows.ps1 -Exe release\Vesper.exe
```

The optional live flag verifies the default API and TMDB first. The native smoke test then switches the test profile to the loopback fixture and checks HLS, DASH, server switching, resolution, captions, fullscreen, episodes and local playback. WebView2 automation supplies the file chooser selection. The test closes the launched instance. `VESPER_SCREENSHOTS=1` also enables native screenshots.

The Windows test also pairs the real executable with a separate mobile-sized Chrome client in both hosting directions. By default two local servers supply independent video sources and one room server. Set `VESPER_LIVE_PARTY=1` only when verifying a published build. This opens the deployed site, creates temporary rooms on its configured service, and still uses the generated loopback media. It does not send invitations.

The main suite checks eight separate viewers, full rooms, links, code entry, lobby transitions, disconnects, host reload, speed, episodes, local pause, captions, server switching, phone fullscreen, and a deliberately stalled stream. The server test runs the production HTTP and WebSocket entrypoint against synthetic providers. It holds a segment open until eight clients have each read the leading bytes and verifies that exactly one upstream request was made.

Use `node tests/capture.mjs desktop mobile` for deterministic UI checks or omit the sizes to exercise all reference viewports. `node tests/performance.mjs` measures startup and time to playback on the fixture. Those times describe this machine and test service only.
