# Verification

The [call tests](call.spec.mjs) use real browser WebRTC connections on a local test server with fake devices and no external ICE services. They cover consent, camera removal, audio transmission, holding and releasing the mic, dragging to either edge, phone rotation, fullscreen, staying in a call while browsing, multi-user reconnection and device cleanup. Set `VESPER_CALL_BENCH=1` for the optional [movie and call comparison](../docs/watch-party-calls.md). The Windows checks inject synthetic camera and mic tracks only in local tests.

Use Node.js 22.18+ or 24+, installed Chrome or Edge, and FFmpeg with H.264, AAC, VP9 and Opus encoders. The release files need none of the development tools.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run build
npm.cmd test
npm.cmd ci --prefix server --ignore-scripts
npm.cmd test --prefix server
```

The suite builds a synthetic moving video with quiet noise in `.dev/media`. It creates HLS and DASH with 1080p, 360p and 180p versions, a 1920 × 800 cinema crop, progressive MP4 and WebM files. A temporary HTTP service on a random loopback port responds with the API contract, generated media, byte ranges and subtitle samples. Catalogue artwork is stubbed for repeatable browser tests. No commercial films or external provider streams are used.

[Audio tests](audio.spec.mjs) verify the actual first audio segment with English as the provider default and Korean as the original. The same HLS and DASH checks run in Windows. They use generated noise and separate segment paths for each track. Coverage includes manual switching while paused, late originals, missing labels and HD dubs.

[Quality tests](quality.spec.mjs) check the first media requests, equal-resolution bitrate selection, measured segment rates, misleading labels, stream changes, delayed HD results, widescreen display and explicit lower-quality playback. A simulated native-only browser checks the choice of HLS URL. [Relay tests](../server/server.test.mjs) check the filtered playlist over HTTP. These tests do not exercise the iOS system decoder.

[On-device upscaling tests](upscale.spec.mjs) render a generated chart with WebGL 2, compare flat colors and edge contrast to the original and verify the decoded dimensions stay unchanged. The suite covers seeking, resizing, captions, saved preferences, unsupported devices, context loss and dropped frames.

[Viewer tests](viewers.spec.mjs) cover first entry, name edits, same-browser tabs, name collisions between browsers, active and paused playback, tracker outages and privacy for local media. [Reader tests](../server/presence.test.mjs) check access control, CORS, ordering, cleanup and capacity. Use `owner/build.ps1 -Verify` on Windows to render the desktop view with sample names and no network access.

[Direct stream tests](stream-link.spec.mjs) use a second loopback origin for video. They check private playback, signed query strings, fallback between routes, unsupported DASH recovery, watch-party isolation, and phone fullscreen. [URL tests](stream-link.test.mjs) cover invalid schemes, credentials and embedded players.

[Streaming tests](streaming.spec.mjs) check decoded video height, play position, pause state, speed, source selection, retries, failures, stale responses, server and subtitle preference across episodes, saved cards and settings. The other browser checks cover browsing, keyboard shortcuts, local files, accessibility, phone controls and subtitle placement. Use `npm.cmd run test:unit` to run domain tests alone. Set `$env:BROWSER='msedge'` for Edge.

## Live catalogue and native app

`npm.cmd run test:live` checks metadata and TMDB images from the configured service. It opens Home, Browse, More Info, a season and Search. It does not request a film stream. Set `$env:VESPER_LIVE_SHOTS='1'` beforehand to capture the pages under `.dev/captures`.

After [building the Windows package](../desktop/README.md), use the following commands to test the actual release with its own temporary user profile.

```powershell
node tests/fixtures.mjs
$env:VESPER_LIVE_API='1'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tests\windows.ps1 -Exe release\Vesper.exe
```

Set `$env:VESPER_TEST_UPGRADE='1'` to reproduce an upgrade with an obsolete local API setting. The disposable WebView profile also checks a working local service, deliberate overrides and an offline hosted service.

The optional live flag verifies the default API and TMDB first. The native smoke test then switches the test profile to the loopback fixture and checks HLS, DASH, server switching, resolution, captions, fullscreen, episodes and local playback. WebView2 automation supplies the file chooser selection. The test closes the launched instance. `VESPER_SCREENSHOTS=1` also enables native screenshots.

The Windows test also pairs the real executable with a separate mobile-sized Chrome client in both hosting directions. By default two local servers supply independent video sources and one room server. Set `VESPER_LIVE_PARTY=1` only when verifying a published build. This opens the deployed site, creates temporary rooms on its configured service, and still uses the generated loopback media. It does not send invitations.

[Sound boost tests](sound.spec.mjs) exercise the real Web Audio graph in Chrome. An offline render checks voice-band gain, bass balance, transients and the Off path. A parallel meter in Chrome and WebView2 verifies audio, mute, source changes and context cleanup. A second HTTP origin denies CORS to check the player can keep native audio and restore the boost on a compatible source. The phone tests use emulated viewports.

[Provider tests](providers.spec.mjs) cover late source discovery, original-language upgrades, manual choices and failures. Windows runs the same delayed source scenario. The server tests simulate eight viewers sharing a single provider lookup.

Chrome and WebView2 also verify that a provider denial leaves the original playing in Vesper. Browser tests cover older API responses, rejected embed pages, retrying and native controls with an HLS fixture labelled VidFast. The server tests use a fake browser to verify immediate cleanup after HTTP errors and navigation failures.

The main suite checks eight separate viewers, full rooms, links, code entry, lobby transitions, disconnects, host reload, speed, episodes, shared playback controls, delayed clocks after resume, captions, server switching, phone fullscreen and a deliberately stalled stream. The server test runs the production HTTP and WebSocket entrypoint against synthetic providers. It holds a segment open until eight clients have each read the leading bytes and verifies that exactly one upstream request was made.

Use `node tests/capture.mjs desktop mobile` for deterministic UI checks or omit the sizes to exercise all reference viewports. `node tests/performance.mjs` measures startup and time to playback on the fixture. Those times describe this machine and test service only.

## Controlled network checks

After building, run the following optional Chrome tests. They generate local HLS and DASH signals at 1080p and 360p. No live providers are involved. Set `$env:VESPER_ROUNDS='3'` to repeat each case three times.

- `node tests/network.mjs --adaptive` selects Auto, reduces the connection from 8 to 1.6 Mbps at three seconds and restores it to 12 Mbps at eleven seconds. It checks the decoded picture drops to 360p and returns to 1080p on both engines.
- `node tests/network.mjs --same-size` uses two encodes of the same 1080p pattern on each engine. It verifies that Best available starts on the higher bitrate, switches to a lighter copy on a slow link and returns to the higher one when the link recovers.
- `node tests/network.mjs --lighter` compares a single Full HD source with an additional lower-bitrate Full HD copy under a steady 3 Mbps limit. The second copy appears after 2.4 seconds. The elapsed time beyond actual video progress includes reconnection time.
- `node tests/network.mjs` measures startup and buffering for the best available original at 8 and 3 Mbps. Supply a previous standalone HTML build as an argument to compare versions.

The scripts write JSON measurements into `.dev/`. Results depend on the encoder, device and network profile. Streaming services may offer different quality levels or take longer to deliver a segment.
