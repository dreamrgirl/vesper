# Vesper API integration

[The network client](src/api.ts) uses HTTP GET. The packaged clients default to the hosted service. Development builds without a configured base use `http://localhost:8787`. Use the Connection settings dialog or set `VITE_API_BASE_URL` for a different build default. For cross-origin clients the server must support CORS for catalogue responses, playlists, video segments, direct media and captions. The portable page can have a null origin. The desktop page runs at `https://vesper.localhost/`. Neither client needs credentials for the current API.

## Routes

| Endpoint | Parameters | Response used |
| --- | --- | --- |
| `/api/home` | None | `hero` and `rows[{title,items}]` |
| `/api/browse` | `type`, `page` | `items`, `pages` |
| `/api/anime` | `type=tv` or `type=movie`, `page` | Japanese-language animation by popularity, with `items`, `page` and `pages`. Each item keeps its TMDB type and ID. |
| `/api/search` | `q` | `results` |
| `/api/title` | `type`, `id` | Item with genres, runtime, `original_language` and `seasons[{n,name,episodes}]` |
| `/api/season` | `id`, `n` | `episodes[{n,title,overview,still,runtime}]` |
| `/api/resolve` | `type`, `tmdb`, optional `season`, `episode`, `orig`, `complete`, `after` | Ranked `streams`, merged `captions`, `partial`, optional `wait_for_providers` and `source_status` |
| `/api/captions` | Same as resolve | One additional look for `captions` if the subtitle menu opens with an empty list |

An item carries a numeric TMDB `id`, `type` of `movie` or `tv`, `title`, `year`, `rating`, `overview`, `poster` and `backdrop`. TMDB paths are combined with the [TMDB image base and size](https://developer.themoviedb.org/docs/image-basics). The [catalogue model](src/catalog.ts) keeps movie and series identity separate. A movie uses a position key such as `movie:550`. An episode uses `tv:550:2:14`.

Catalogue cards and the details endpoint supply `original_language`. The client starts resolving within 350 ms even when the details endpoint is slow. If neither the card nor the resolver identifies the original, the player also checks the pending title lookup before asking the viewer. The selected season loads alongside the stream request. Other seasons load on demand.

## Playback

The [streaming controller](src/streaming.ts) uses `stream.play_url` for [hls.js](https://github.com/video-dev/hls.js), [dash.js](https://dashif.org/dash.js/pages/quickstart/setup.html) or direct media according to `kind`. On native-only HLS devices it prefers the optional `stream.hd_play_url` while the HD minimum is active. This relay URL filters the master playlist before the operating system chooses a variant. The ordinary URL remains available for Auto and older backends. The build uses local compressed modules under `engines/`. A hosted deployment must permit local scripts, blob modules and media, the configured service, and images from `image.tmdb.org`.

For a catalogue source that can be delivered either way, the resolver can optionally supply an absolute `direct_play_url` alongside its normal `play_url`. Both must identify the same authorized media, language and format. Only offer the direct address when it is usable by the viewer’s browser without private headers or server credentials. The browser tries it first. On a network or decoder failure it retries the regular route once, retaining the position and play state. Source selection and audio checks still apply. The client ignores raw upstream `url` fields. Resolvers that only return `play_url` need no changes.

**Open stream** is a separate browser-only path. [Link validation](src/stream-link.ts) accepts direct HTTPS media links and HTTP on loopback for local servers. The link is neither submitted to the resolver nor relayed through a Vesper endpoint. No server-side proxy accepts a link from this control. The viewer must supply a fresh link if access expires.

The resolver checks HLS audio renditions and DASH audio adaptation sets along with the provider labels. It [normalizes language names and codes](server/languages.mjs) and returns one choice per known language and server. Tracks may share a playback URL. The player uses [hls.js audio selection](https://hlsjs.video-dev.org/api-docs/hls.js.hls.setaudiooption), [dash.js track selection](https://dashif.org/dash.js/pages/usage/track-selection.html) or the [native audio track list](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/audioTracks) where supported. Unlabelled audio, subtitle languages and server names never count as proof of an original. These checks rely on metadata and cannot identify an incorrectly labelled recording by listening to it.

Concurrent requests for the same title, episode and original language share a lookup. On a partial result the client makes one follow-up after 1.5 seconds, adding `complete=1` if the server advertised `wait_for_providers`. A confirmed HD original can start early. A dub, an unverified track or a low-resolution original waits for the remaining providers. Changing episodes or closing the player cancels outstanding client requests.

When `playback.providerUpdates` is enabled, the final response can include `source_status` with a `checked` count and `pending` and `unavailable` lists of provider names. While `pending` has entries, repeat the request with the same title, episode and language plus `after=<checked>`. Merge the returned streams into the current choices. A 15-second response with the same counter is a heartbeat. Stop when status is absent or no checks remain. A new source can improve the default in the same language. An explicit server choice stays selected.

When `/api/health` reports `playback.providerDiagnostics`, `source_status.issues` can map unavailable provider names to a reason such as `{"VidFast":"http_403"}`. Possible values are `http_4xx` or `http_5xx` with numeric status codes, `busy`, `timeout`, `browser_unavailable`, `navigation_failed`, `verification_error`, `player_error` and `no_source`. A `verification_error` means the provider's verification widget reported an error. Treat the field as optional. An absent reason does not prove the provider denied access.

Clients play HLS, DASH and direct video files through Vesper. Provider web pages, popup links and iframe players are unsupported. A provider needs a media endpoint compatible with the player and the viewer’s access rights. Returning only an embed URL leaves the source unavailable.

### Buffering and bandwidth

**Best available** starts with the highest-ranked original. If no HD copy works, the best available lower resolution in the same language is allowed. **1080p minimum** explicitly enforces the [resolution check](src/quality.ts). Standard video needs at least 1080 lines. For a wider cinema crop the player also accepts at least 1920 pixels across and at least 720 lines. A 1920 × 800 frame is labelled **1080p [Widescreen]** and shown without stretching. The player checks [intrinsic dimensions](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/videoHeight) before play and on resize. Where available it also samples [decoded frame dimensions](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback) to account for non-square pixels. Pixel dimensions alone cannot detect a blurry encode or an upscale performed by the source.

Best available prefers the largest HLS or DASH picture. With the explicit 1080p minimum, HLS starts on the lighter eligible variant and DASH can adapt among eligible representations. The native HLS relay preserves alternate audio and subtitle tracks, rejects an all-SD master with HTTP 406, and keeps unlabelled variants when the decoder must decide. Media playlists pass through the resolution filter unchanged. See `playback.nativeHdPlaylists` on `/api/health`.

After eight seconds with no progress and insufficient media data the player can try an alternate rendition or a different server with the same language. If a decoded picture falls below the minimum the player retries from the same position. Only the viewer can relax an explicit 1080p minimum. **Auto** enables ordinary adaptive streaming. A fixed quality requests that representation when available. Higher bitrates may increase buffering on a slow connection.

In Best available or 1080p minimum, two consecutive HLS segments that each take over 110% of their playing time to download can trigger one attempt at a lighter Full HD source. It must match the current language and have a declared peak bitrate within 82% of the slower measured transfer rate at the current playback speed. The original remains available if the alternative fails. The client never combines media segments from different servers.

**Auto** releases the [hls.js quality lock](https://hlsjs.video-dev.org/api-docs/hls.js.hls.loadlevel) and keeps its bandwidth history. For lower resolutions it limits the forward queue to about eight seconds or two segments, whichever is longer. Two sufficiently fast transfers can refresh a stale estimate so the next safe switch can restore HD. DASH rebuilds the full set of representations using its last safe throughput estimate and a [recent-sample harmonic mean](https://dashif.org/dash.js/pages/usage/abr/throughput-calculation.html). Both engines keep their buffer and throughput protections. Native HLS uses the system player’s adaptive logic. With only one available encode there is no alternative quality to select.

The relay streams bytes as they arrive. Identical finite HLS and DASH segments can share an upstream download and a short-lived in-memory copy. Keys include the complete URL and request headers. The pool skips ranges, unknown lengths, responses over 8 MiB and private or non-cacheable responses. It reserves capacity for requested segments and looks ahead by at most two segments. Render defaults to 48 MiB of retained segments and six active pool downloads. The separate next-episode lookup is off on Render unless `PREFETCH_NEXT=1`.

Splitting a movie across unrelated providers can mix different edits, timestamps, audio and keyframes. [HLS variant streams must align](https://www.rfc-editor.org/rfc/rfc8216.html#section-6.2.4). For a catalogue you control, use aligned renditions with equivalent CDN mirrors and [content steering](https://reference.dashif.org/dash.js/v5.2.0/samples/advanced/content-steering.html). The current player switches complete sources and preserves playback position.

## Watch party protocol

### Call signalling

The `joined` envelope advertises `calls: true` on supporting servers. A client joins separately with `{op:"call",active:true}`. The server sends that socket a `call-ready` message with a fresh call address and ICE configuration. The public roster includes a temporary `call` address for enrolled seats and `camera: true` for active cameras. A call address never grants access to a seat.

When Turnix or Cloudflare TURN is configured, `call-ready.ice` can include short-lived relay credentials. Treat the array as private and pass it to the browser's WebRTC implementation without logging it. The server announces a caller to the room only after sending that socket its ICE configuration. Credential requests do not block playback commands. If the selected relay provider is unavailable, the server sends the remaining ICE servers.

The lower-numbered seat in each pair offers two bidirectional WebRTC transceivers for voice and camera. A `signal` message includes `from`, `to` and a session description, ICE candidate or restart request. The server verifies both endpoints in the same room and relays a bounded message only to the other socket. The sender has a separate signalling budget and a 32 KiB maximum message size for SDP. Playback messages retain the 4 KiB limit.

Send `{op:"camera",from,on}` when camera availability changes. Send `{op:"call",active:false}` to leave the call while keeping the watch party. A disconnect or replacement invalidates the address. A reconnecting tab negotiates fresh connections. A reload requires a new opt-in. See [network configuration and privacy](docs/watch-party-calls.md).

### Playback and membership

The [room service](server/party.mjs) upgrades `/api/party` on the existing HTTP port. The [client](src/party.ts) converts HTTPS to WSS and HTTP to WS. The party endpoint comes from the saved watch party setting, then `VITE_PARTY_BASE_URL`, then the build’s `VITE_API_BASE_URL`, then the current API. Set `VITE_SITE_URL` when building standalone clients to give them a public invite destination. The invite fragment contains only a guest code. Pasting a link never changes the API endpoints.

- Send `create`, `join` with an eight-character `code`, or `resume` with the code and a private `token`. The `joined` response returns the viewer’s seat, token and projected room clock. Seat zero is the host. A token stays in that tab’s session storage.
- Host `sync` messages contain only a catalogue coordinate (type, numeric ID and optional season and episode), seconds, playing state and speed. Null media returns everyone to the lobby. The service projects elapsed time for late joiners and accounts for measured connection delay. Guests receive `state` updates and correct playback if drift exceeds 0.8 seconds during play or 0.1 seconds when paused.
- `status` and `roster` report anonymous readiness. Guests can `refresh` their clock and `leave`. A host leaving ends the room. An unexpected host disconnect freezes the clock and reserves the seat for 45 seconds. The server discards a room after 12 hours. The service limits control payloads to 4 KiB and rate-limits connections and messages.
- `PARTY_SIZE` defaults to 8 including the host (range 2–32). `PARTY_ORIGINS` is a comma-separated replacement for the built-in Pages, WebView2 and portable-file origins (`https://dreamrgirl.github.io,https://vesper.localhost,null`). Loopback and same-host HTTPS are also allowed. Only include `null` if serving portable documents. Keep one service instance while rooms are in memory. A deploy loses active rooms. Before scaling horizontally use shared room storage and publish/subscribe because [Render distributes connections across instances](https://render.com/docs/websocket).

`/api/health` exposes aggregate room, connection, and relay cache counts. A room limit is separate from service capacity. At 4 Mbps per viewer, eight relayed streams use about 14.4 GB per hour before overhead. Shared downloads reduce upstream requests. [Render measures outbound data for every copy](https://render.com/docs/outbound-bandwidth). Check the workspace’s usage and bandwidth allowance. A [free service can take about a minute to wake](https://render.com/docs/free).

The server menu shows `language`, `original`, `server`, `providerName` and `height`. Quality choices combine manifest representations and server heights in the selected audio language. A source change saves the time and play state, detaches the previous engine and restores the state after the new metadata arrives. A current-manifest quality choice uses the engine's own controls. The client does not use the upstream debug URL or synthesize proxy headers.

The [caption parser](src/captions.ts) consumes a fetched `caption.url` or local file as SRT or WebVTT. Language and source identify tracks, including multiple providers for the same language. A delayed download cannot replace a newer selection. A failed download keeps the last valid cues. The renderer displays plain text and ignores embedded markup.

## Live website viewers

The hosted site sends a small text POST to `/api/presence` at entry, on activity changes and every 30 seconds while active. The request carries the nickname, random browser and tab IDs, a sequence number, status and current catalogue title when applicable. It omits media URLs, local filenames, playback positions and search queries. The server accepts writes only from configured site origins and returns no list or count. Names are unverified labels and cannot authorize access.

The separate [Windows owner reader](owner/README.md) uses an authenticated, non-cacheable report. It is independent of watch parties and cannot be opened from the website. One server process keeps a bounded table in memory. Leaving drops the name and title. Missing heartbeats expire after 90 seconds. Restarting the service clears the table, and active pages report again automatically.

## Which device makes each request?

The website and the Windows WebView both use the configured API. Hosting the static page on GitHub Pages does not require hosting that API on Render. The Windows executable embeds the client and still needs a separate service for the catalogue and stream lookup.

| Request | Current path | When the viewer can connect directly |
| --- | --- | --- |
| Catalogue and source lookup | The client calls the configured API, which contacts providers | The provider offers a browser API with [CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS) for the site and requires no confidential credentials in the client |
| Video data | The bundled API supplies proxy URLs for HLS and files, and maintains DASH sessions | The API returns a provider-authorized `play_url` or an optional `direct_play_url` for the same track. A viewer can also supply a private link through **Open stream** |
| Subtitles | The client fetches `caption.url` | The subtitle host allows browser reads from the site |

For direct HLS playback with [hls.js](https://github.com/video-dev/hls.js#cors), every playlist and segment must allow cross-origin GET requests. The same browser access requirements apply to JavaScript-loaded DASH manifests and segments. A provider can permit playback from a video CDN while still requiring a server for lookup. If it requires a server-side session or binds playback to the resolver's IP, keep those requests together on a compatible service. Never ship server credentials to a browser.

The [cross-origin playback test](tests/fullscreen.spec.mjs) runs the API and a synthetic HLS origin on separate ports. It checks that the media origin receives the segment requests and the API carries no video bytes. It makes no requests to commercial providers.
