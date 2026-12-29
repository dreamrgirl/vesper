# Vesper API integration

[The network client](src/api.ts) uses HTTP GET. The default base is `http://localhost:8787`. Use the Connection settings dialog or set `VITE_API_BASE_URL` for a different build default. For cross-origin clients the server must support CORS for catalogue responses, playlists, video segments, direct media and captions. The portable page can have a null origin. The desktop page runs at `https://vesper.localhost/`. Neither client needs credentials for the current API.

## Routes

| Endpoint | Parameters | Response used |
| --- | --- | --- |
| `/api/home` | None | `hero` and `rows[{title,items}]` |
| `/api/browse` | `type`, `page` | `items`, `pages` |
| `/api/search` | `q` | `results` |
| `/api/title` | `type`, `id` | Item with genres, runtime, `original_language` and `seasons[{n,name,episodes}]` |
| `/api/season` | `id`, `n` | `episodes[{n,title,overview,still,runtime}]` |
| `/api/resolve` | `type`, `tmdb`, optional `season`, `episode`, `orig` | Ranked `streams`, merged `captions`, `partial` |
| `/api/captions` | Same as resolve | One additional look for `captions` if the subtitle menu opens with an empty list |

An item carries a numeric TMDB `id`, `type` of `movie` or `tv`, `title`, `year`, `rating`, `overview`, `poster` and `backdrop`. TMDB paths are combined with the [TMDB image base and size](https://developer.themoviedb.org/docs/image-basics). The [catalogue model](src/catalog.ts) keeps movie and series identity separate. A movie uses a position key such as `movie:550`. An episode uses `tv:550:2:14`.

Opening a title starts a metadata lookup. If it is still pending after 1.2 seconds, playback can resolve with the known identifiers. The selected season loads in parallel with the stream request. Other seasons load when selected. New searches cancel superseded queries.

## Playback

The [streaming controller](src/streaming.ts) consumes only `stream.play_url`. The `kind` determines whether to attach [hls.js](https://github.com/video-dev/hls.js), [dash.js](https://dashif.org/dash.js/pages/quickstart/setup.html) or direct media. The HLS engine falls back to native HLS on compatible devices without Media Source support. The build uses the local compressed modules under `engines/`. A hosted deployment must permit local scripts, blob modules and media, the configured service, and images from `image.tmdb.org`.

A partial result is usable immediately. Vesper reissues the same query once after 1.5 seconds, merges new sources and tracks, and leaves the current stream running. A failed refresh leaves a working stream alone. Switching episodes or closing the player aborts the fetches, timer, media attachment and subtitle request.

The server menu shows `language`, `original`, `server`, `providerName` and `height`. Quality choices combine manifest representations and the available server heights. A source change saves the time and play state, detaches the previous engine and restores the state after the new metadata arrives. A current-manifest quality choice uses the engine's own controls. The client does not use the upstream debug URL or synthesize proxy headers.

The [caption parser](src/captions.ts) consumes a fetched `caption.url` or local file as SRT or WebVTT. Language and source identify tracks, including multiple providers for the same language. A delayed download cannot replace a newer selection. A failed download keeps the last valid cues. The renderer displays plain text and ignores embedded markup.

## Which device makes each request?

The website and the Windows WebView both use the configured API. Hosting the static page on GitHub Pages does not require hosting that API on Render. The Windows executable embeds the client and still needs a separate service for the catalogue and stream lookup.

| Request | Current path | When the viewer can connect directly |
| --- | --- | --- |
| Catalogue and source lookup | The client calls the configured API, which contacts providers | The provider offers a browser API with [CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS) for the site and requires no confidential credentials in the client |
| Video data | The bundled API supplies proxy URLs for HLS and files, and maintains DASH sessions | The API returns an absolute, provider-authorized `play_url` valid from the viewer’s device. The player already accepts this form |
| Subtitles | The client fetches `caption.url` | The subtitle host allows browser reads from the site |

For direct HLS playback with [hls.js](https://github.com/video-dev/hls.js#cors), every playlist and segment must allow cross-origin GET requests. The same browser access requirements apply to JavaScript-loaded DASH manifests and segments. A provider can permit playback from a video CDN while still requiring a server for lookup. If it requires a server-side session or binds playback to the resolver's IP, keep those requests together on a compatible service. Never ship server credentials to a browser.

The [cross-origin playback test](tests/fullscreen.spec.mjs) runs the API and a synthetic HLS origin on separate ports. It checks that the media origin receives the segment requests and the API carries no video bytes. It makes no requests to commercial providers.
