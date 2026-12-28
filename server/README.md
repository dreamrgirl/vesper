# Kino

A tiny streaming front-end: browse and search films/series, resolve direct sources from
several providers, and play them in a fast custom player.

```
npm install
npm run build          # bundles the client into dist/
npm start              # http://localhost:8787  (server + static)
npm run dev            # vite on :5173, proxies /api to :8787
```

## How it fits together

```
browser (src/)
  main.ts      router + views (home / browse / search / title / watch)
  player.ts    custom player: hls.js + dash.js, controls, captions, quality, resume
  api.ts       typed fetch helpers

server/ (node, no framework)
  server.mjs   static + /api/* + /dash/<token>/*
  dash.mjs     DASH session store (cookie + relative segment tree)
  providers/
    index.mjs  registry: resolve every provider in parallel, flatten to streams[]
    vidrock.mjs  vidrock.net — AES-GCM encrypted server list, HLS, VTT subtitles
    vidlink.mjs  vidlink.pro — Go-wasm id encoder, DASH (cookie) + mp4 fallback
    adv/         vidlink's own encoder (glue + wasm)
```

### Provider contract
Each adapter exports `{ id, name, resolve(ctx) }` and returns
`{ streams: [{ key, provider, providerName, server, kind, url, quality, codec, size,
origin, language, captions }] }`. Nothing upstream knows which site a stream came from.

- `origin` is the Referer/Origin the CDN expects; the client passes it to `/api/proxy`
  as `&o=` so new CDN hostnames need no server change.
- `language` is the audio language the provider advertises. `/api/resolve?orig=<code>`
  tags each stream `original: true|false|null` against TMDB's `original_language`, sorts
  originals first, and the player prefers them (fastest manifest within the group).
- `/api/probe?url=&bytes=&o=` measures TTFB (and throughput for progressive files) so the
  player can rank sources before playing. Dead/429 streams score last.

### API
| route | what |
|---|---|
| `GET /api/home` | hero + 4 rows (trending, movies, series, top rated) |
| `GET /api/browse?type=&page=` | popular films / series |
| `GET /api/search?q=` | TMDB multi-search |
| `GET /api/title?type=&id=` | details, seasons, original language |
| `GET /api/season?id=&n=` | episode list |
| `GET /api/resolve?type=&tmdb=&season=&episode=&orig=` | all streams, language-tagged |
| `GET /api/probe?url=&bytes=&o=` | TTFB / throughput |
| `GET /api/sub?url=&o=` | SRT → VTT (VTT passes through) |
| `GET /api/proxy?url=&o=` | streams bytes with Range + Referer, rewrites m3u8 |
| `GET /dash/<token>/<file>` | DASH session: forwards to the provider tree with its cookie |

## Player
`space/k` play · `←/→` 5s (`shift` 10s) · `↑/↓` volume · `j/l` 10s · `m` mute · `f`
fullscreen · `c` cycle captions · `p` PiP · `,/.` speed · `0-9` jump · `Esc` back.
Resume position is stored per title/episode in `localStorage`.

Bottom bar: captions, speed, quality (hls levels), **episodes** (series only — season
dropdown + episode list), **servers** (grouped Original audio / Dubbed / Other), PiP,
fullscreen.

## Speed (measured with `node bench.mjs`)

| call | before | now |
|---|---|---|
| `/api/resolve` movie, cold | 20.3 s | 1.4–1.9 s |
| `/api/resolve` movie, warm | 20.0 s (no cache) | ~10 ms |
| `/api/resolve` tv episode, cold | 19.8 s | 1.1–1.3 s |
| `/api/resolve` tv episode, warm | 19.8 s | ~8 ms |
| `/api/title` cold / warm | 0.52 s / 0.15 s | 0.13 s / 5 ms |
| next episode after prefetch | ~20 s | ~5 ms |

What made the difference:
- **Captions were blocking everything.** `sub.vdrk.site` answers 522 after a 20 s
  Cloudflare timeout; it was awaited inside the resolve. Captions now have their own
  1.5 s deadline, their own endpoint (`/api/captions`) and never hold up playback.
- **Every provider has its own deadline** (4 s guard + 3 s HTTP abort). One slow site
  costs at most that, never the request.
- **In-memory TTL cache + in-flight coalescing** for TMDB, resolve and subtitles
  (`server/cache.mjs`). TTLs stay far below signed-URL expiry.
- **2.2 s response budget**: whatever has answered is returned immediately with
  `partial: true`; late providers still fill the cache, so the next call is complete.
- **Boot warm-up** (wasm encoder + TLS to providers) and **next-episode prefetch** 1 s
  after an episode resolves.
- **Authored quality probe** of each HLS master (700 ms max, cached 6 h) so streams sort
  original-audio first, then 1080p/720p/480p.

## 1080p rule

A source counts as HD when its **width is ≥ 1920** (or height ≥ 1080) — films are
letterboxed, so a 1080p master is usually 1920x800. `server/quality.mjs` parses the HLS
master for the real `RESOLUTION=` and keeps `width` + `height` on every stream.

Ordering: original audio first → HD before non-HD when no original-language stream is HD
→ larger frame first. If no stream reaches 1920 wide, the resolve waits once for the
VidCore gap filler (browser mint, ~10–18 s) so the first answer already carries 1080p;
if a manifest probe timed out and quality is unknown, the fill runs in the background.

Measured on 12 titles: all have a ≥1920-wide source (VidRock alone for 11, VidCore for
the one that caps at 720p). Inception plays at 1920x800 with a ~150 s buffer.

## Providers (3)
| provider | what it gives | how |
|---|---|---|
| **vidrock** | HLS, per-language mirrors, 1080p on ~60% of titles | JSON API, URLs AES-GCM encrypted in their bundle |
| **vidlink** | DASH 480p + mp4 fallback, most complete caption set | Go-wasm id encoder, cookie on the manifest |
| **vidcore** | 2160p / 1080p — fills the titles vidrock caps at 720/800p | Cloudflare-gated API, so the manifest URL is minted by the local Chrome (playwright-core). Runs **only** when no fast provider has 1080p, in the background, so it never slows a resolve. URL is signed for ~4 min; cached 2.5 min. |

Disable the filler with `VIDCORE=0`. It needs Chrome or Edge installed; without them
`/api/health` reports `gapFiller.available: false` and nothing else changes.

## Temporary subtitles

Titles that ship no subtitles from any provider get one from OpenSubtitles' public REST
search (original language + English), converted to VTT and written to `server/.subcache/`.
They are served from `/api/sub/file/<name>` with `temporary: true`; the player calls
`/api/sub/release?name=…` when it closes, and anything left is swept after 6 h.
Kill switch: `SUBS_ONLINE=0`. `/api/health` → `temporarySubtitles: {files, mb}`.

## Known state
- Two live providers from this network: **vidrock** (HLS, 4–5 servers, per-language audio,
  VTT subtitles) and **vidlink** (DASH 480p HEVC + mp4 fallback). Everything else probed
  (embed.su, vidbinge, vidfast, vidsrc.*, 111movies, moviesapi, vidcore) was parked,
  Cloudflare-blocked or obfuscated.
- vidrock's language labels drive the original/dub choice; vidlink streams carry no
  language, so they land under "Other sources".
- No parallel fetching yet — that is the next step for buffering.

## Next
1. Parallel segment/range prefetch + mirror racing across the vidrock servers.
2. Byte-identical mirror detection for true bandwidth aggregation.
3. Tauri shell wrapping the same server for a local-only app.
