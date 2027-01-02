// Vesper: static files, media API and watch parties on one port.
//
// Speed model:
//   - every provider is asked in parallel, each with its own deadline
//   - metadata + resolves + captions are cached in memory (TTL well under URL expiry)
//   - identical concurrent requests share one in-flight promise
//   - captions are fetched on their own deadline and never block playback
//   - optional next-episode lookups are disabled on Render by default
// keep the Playwright browser inside node_modules so build-time and runtime see the same path
process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || '0';

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { providers } from './providers/index.mjs';
import { createSession, getSession, dashQuality } from './dash.mjs';
import { audioStreams, describeAudio, orderStreams } from './audio.mjs';
import { languageCode, languageName as langName } from './languages.mjs';
import { cached, get, set, stats as cacheStats, withTimeout } from './cache.mjs';
import { resolutionQueue } from './resolution.mjs';
import { collectCaptions, mergeCaptions } from './captions.mjs';
import { hlsQuality, inferHeight, isHd, nativeHdMaster } from './quality.mjs';
import * as prefetch from './prefetch.mjs';
import { attachParties } from './party.mjs';
import { presence } from './presence.mjs';
import * as vidcore from './providers/vidcore.mjs';
import * as subs from './subs-fallback.mjs';
import { slowProviders } from './providers/slow.mjs';
import { sourceUpdates } from './source-updates.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.env.PORT || 8787);
const TMDB_KEY = process.env.TMDB_KEY || '4e44d9029b1270a757cddc766a1bcb63';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// On Render (512 MB) the browser path is slower and only one browser fits: wait longer for
// vidrock and skip the VidCore filler unless it is explicitly enabled.
const ON_RENDER = process.env.RENDER === 'true' || process.env.RENDER === '1';
if (ON_RENDER && process.env.VIDCORE === undefined) process.env.VIDCORE = '0';

const TTL = {
  tmdb: 10 * 60_000,
  home: 5 * 60_000,
  resolve: 4 * 60_000,
  captions: 30 * 60_000,
  quality: 6 * 60 * 60_000,
  subs: 30 * 60_000,
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.wasm': 'application/wasm',
};

// ---------- helpers ----------
const json = (res, code, body) => {
  const s = JSON.stringify(body);
  res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(s), 'access-control-allow-origin': '*' });
  res.end(s);
};
const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,HEAD,OPTIONS',
  'access-control-expose-headers': '*',
};

const tmdb = async (p, params = {}) => {
  const u = new URL('https://api.themoviedb.org/3' + p);
  u.searchParams.set('api_key', TMDB_KEY);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  const key = 'tmdb:' + u.pathname + '?' + u.searchParams.toString();
  return cached(key, TTL.tmdb, async () => {
    const r = await fetch(u, { headers: { 'User-Agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('tmdb ' + r.status);
    return r.json();
  });
};

// which site a media host expects as Referer/Origin (fallback when a stream has no origin)
const ORIGIN = [
  [/hakunaymatata\.com$|fzmovies\.(net|cms)$/, 'https://vidlink.pro'],
  [/hscow\.com$|ngcloud\.app$|planetaryodyssey\.xyz$|vdrk\.site$|doomsday\.mom$/, 'https://vidrock.net'],
];
const originFor = (url) => {
  try {
    const h = new URL(url).hostname;
    for (const [re, o] of ORIGIN) if (re.test(h)) return o;
  } catch {}
  return null;
};
// media playlists seen by the proxy: id -> { segs, headers }
const playlists = new Map();
// The pipeline observes browser backpressure and cancels the reader on disconnect.
async function relayMedia(req, res, response, cacheControl, type) {
  if (!response.ok || /no-cache|no-store/i.test(response.headers.get('cache-control') || '')) cacheControl = 'no-store';
  const out = { ...cors, 'cache-control': cacheControl, 'accept-ranges': 'bytes',
    'content-type': type || response.headers.get('content-type') || 'application/octet-stream' };
  if (!response.headers.has('content-encoding')) {
    for (const key of ['content-length', 'content-range']) {
      const value = response.headers.get(key);
      if (value) out[key] = value;
    }
  }
  if (!res.destroyed) res.writeHead(response.status, out);
  if (req.method === 'HEAD' || !response.body || res.destroyed) {
    await response.body?.cancel().catch(() => {});
    return res.end();
  }
  try { await pipeline(response.body, res); }
  catch { res.destroy(); }
}

const proxyFor = (u, origin) => `/api/proxy?url=${encodeURIComponent(u)}${origin ? '&o=' + encodeURIComponent(origin) : ''}`;
const subFor = (u, origin) => `/api/sub?url=${encodeURIComponent(u)}${origin ? '&o=' + encodeURIComponent(origin) : ''}`;

const mapItem = (r) => ({
  id: r.id, type: r.media_type || (r.first_air_date ? 'tv' : 'movie'),
  title: r.title || r.name,
  original_language: r.original_language || null,
  year: (r.release_date || r.first_air_date || '').slice(0, 4),
  poster: r.poster_path, backdrop: r.backdrop_path,
  rating: r.vote_average ? Math.round(r.vote_average * 10) / 10 : null,
  overview: r.overview || '',
});

const CHUNK = /^(.*?)-(\d+)(\.m4s)$/;

async function serveDash(req, res, url) {
  const m = url.pathname.match(/^\/dash\/([a-z0-9]+)\/(.+)$/);
  if (!m) { res.writeHead(404, cors); return res.end('no session'); }
  const sess = getSession(m[1]);
  if (!sess) { res.writeHead(404, cors); return res.end('expired'); }
  const target = sess.base + m[2] + (url.search || '');
  try {
    const segHeaders = { 'User-Agent': UA, ...sess.headers };
    const headers = req.headers.range ? { ...segHeaders, Range: req.headers.range } : segHeaders;

    // DASH segments are numbered; prefetch the next few of the same stream
    const cm = CHUNK.exec(m[2]);
    if (cm && req.method === 'GET' && !req.headers.range) {
      const num = Number(cm[2]);
      const next = [];
      if (!url.search) for (let k = 1; k <= 2; k++) next.push(sess.base + cm[1] + '-' + String(num + k).padStart(cm[2].length, '0') + cm[3]);
      const segment = await prefetch.get(target, segHeaders, next);
      if (segment) {
        const type = cm[1].includes('audio') || /stream3/.test(cm[1]) ? 'audio/mp4' : 'video/iso.segment';
        return relayMedia(req, res, segment, 'private, max-age=60', type);
      }
    }

    const r = await fetch(target, { headers, method: req.method === 'HEAD' ? 'HEAD' : 'GET' });
    return relayMedia(req, res, r, 'private, max-age=30');
  } catch (e) {
    res.writeHead(502, cors); return res.end(String(e.message || e));
  }
}

// ---------- resolve pipeline ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function resolveKey({ type, tmdbId, season, episode, orig }) {
  return `resolve:${type}:${tmdbId}:${season}:${episode}:${orig || ''}`;
}

async function measureQuality(streams) {
  await Promise.all(streams.map(async (s) => {
    if (s.kind !== 'hls' && s.kind !== 'dash') return;
    const headers = { 'User-Agent': UA, ...(s.origin ? { Referer: s.origin + '/', Origin: s.origin } : {}) };
    if (s.kind === 'dash' && /^https?:\/\//i.test(s.url)) s.url = createSession(s.url, headers).url;
    const q = await cached('q:' + (s.origin || '') + ':' + s.url, TTL.quality, () =>
      s.kind === 'dash' ? dashQuality(s.url, UA, 1200) : hlsQuality(s.url, headers, 1200));
    if (q?.audio_tracks) s.audio_checked = true;
    if (q?.audio_tracks?.length) s.audio_tracks = q.audio_tracks;
    s.height = (q && q.height) || s.height || inferHeight(s.url) || null;
    if (q && q.width) s.width = q.width;
    else if (s.height && !s.width) s.width = Math.round((s.height * 16) / 9);
    if (q && q.bandwidth) s.bandwidth = q.bandwidth;
  }));
}

function prepareStreams(streams, ctx) {
  const origCode = ctx.orig || null;
  for (const s of streams) {
    describeAudio(s, origCode);
    s.play_url = s.kind === 'dash' ? s.url : proxyFor(s.url, s.origin);
    if (s.kind === 'hls') s.hd_play_url = s.play_url + '&min_hd=1';
  }
  orderStreams(streams);

  // de-dup identical upstream urls (same file offered under two server names)
  const seen = new Set();
  return streams.filter((s) => {
    const k = JSON.stringify([s.kind, s.url, s.language_code]);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function snapshot(state, ctx, started) {
  const origCode = ctx.orig || null;
  const origName = langName(origCode);
  const lists = state.captionLists.map((l) => ({
    source: l.source,
    items: (l.items || []).map((c) => ({ ...c, proxied: subFor(c.url, c.origin || null) })),
  }));
  const merged = mergeCaptions(lists, { original: origName || origCode });
  const rawCaps = merged.map((c) => ({ language: c.language, code: c.code, url: c.raw, type: c.type, origin: null }));
  const out = orderStreams(state.streams.flatMap(s => audioStreams({ ...s, captions: rawCaps }, origCode)));
  return {
    streams: out,
    captions: merged,
    original: origName || null,
    original_language: languageCode(origCode) || null,
    errors: state.errors,
    timings: { ...state.timings, total: Date.now() - started },
  };
}

/** Kick every provider off; fill `state` as they land. Caller decides how long to wait. */
function beginResolve(ctx, playable) {
  const state = { streams: [], captionLists: [], errors: [], timings: {} };
  const jobs = providers.map(async (p) => {
    const t0 = Date.now();
    try {
      const budget = Number(process.env.PROVIDER_BUDGET_MS || (ON_RENDER ? 16000 : 4000));
      const r = await Promise.race([p.resolve(ctx), sleep(budget).then(() => { throw new Error('timeout'); })]);
      const sources = prepareStreams(r.streams || [], ctx);
      state.streams.push(...sources);
      if (r.captions && r.captions.length) state.captionLists.push({ source: p.id, items: r.captions });
      playable(sources);
      await withTimeout(measureQuality(sources), 1400);
    } catch (e) {
      state.errors.push({ provider: p.id, error: String(e?.message || e) });
    }
    state.timings[p.id] = Date.now() - t0;
  });
  // providers with a separate caption endpoint (vidrock) — their own short deadline
  for (const p of providers) {
    if (typeof p.captions !== 'function') continue;
    jobs.push(withTimeout(p.captions(ctx), 1500, [])
      .then((items) => { if (items && items.length) state.captionLists.push({ source: p.id, items }); })
      .catch(() => {}));
  }
  return { state, done: Promise.all(jobs) };
}

const subFilling = new Set();

/** Background: fetch temporary subtitles for titles the providers ship none for. */
async function fillSubs(ctx, key) {
  if (subFilling.has(key) || process.env.SUBS_ONLINE === '0') return;
  subFilling.add(key);
  try {
    const base = get(key);
    if (!base || base.captions.length) return;
    const langs = [ctx.orig || 'en', 'en'].filter(Boolean);
    const extra = await subs.ensure(ctx, { langs });
    if (!extra.length) return;
    const cur = get(key);
    if (!cur) return;
    const raw = extra.map((e) => ({ language: e.language, code: e.code, url: e.raw, type: 'vtt', origin: null }));
    const payload = {
      ...cur,
      captions: [...cur.captions, ...extra],
      streams: cur.streams.map((s) => ({ ...s, captions: [...(s.captions || []), ...raw] })),
    };
    set(key, payload, TTL.resolve);
    if (process.env.DEBUG) console.log('[subs] filled', key, extra.map((e) => e.code).join(','));
  } catch (e) {
    if (process.env.DEBUG) console.log('[subs] failed', e.message);
  } finally {
    subFilling.delete(key);
  }
}

const background = process.env.SLOW_PROVIDERS === '0' ? [] : slowProviders;
const updates = sourceUpdates({
  providers: background,
  read: get,
  write: (key, result) => set(key, result, result.streams.length || result.source_status.pending.length ? TTL.resolve : 30000),
  prepare: async (streams, ctx) => {
    await measureQuality(streams);
    return streams.flatMap(s => audioStreams(s, ctx.orig));
  },
  merge: (current, added, ctx) => prepareStreams([...current, ...added], ctx),
});

async function finishResolve(ctx, key, full) {
  if (!full.streams.length) return full;
  set(key, full, TTL.resolve);
  if (!full.captions.length) void fillSubs(ctx, key).catch(() => {});
  if (process.env.VIDCORE === '0' || full.streams.some(s => isHd(s) && (!ctx.orig || s.original))) return full;
  const extra = (async () => {
    if (!(await vidcore.available())) return;
    const result = await vidcore.resolve(ctx);
    if (!result.streams?.length) return;
    await measureQuality(result.streams);
    const base = get(key);
    if (!base) return;
    const streams = prepareStreams([...base.streams, ...result.streams.flatMap(s => audioStreams(s, ctx.orig))], ctx);
    const payload = { ...base, streams, timings: { ...base.timings, vidcore: 1 } };
    set(key, payload, 120_000);
    return payload;
  })();
  return await withTimeout(extra, Number(process.env.GAPFILL_WAIT_MS || 22000)) || get(key) || full;
}

const pending = resolutionQueue({ start: beginResolve, snapshot, finish: finishResolve, cached: get });
function resolveEverything(ctx, { complete = true, force = false, budgetMs } = {}) {
  return pending(ctx, resolveKey(ctx), {
    complete, force,
    budgetMs: budgetMs ?? (complete ? 26000 : Number(process.env.RESOLVE_BUDGET_MS || (ON_RENDER ? 15000 : 2200))),
  });
}

// ---------- api ----------
async function api(req, res, url) {
  const p = url.pathname;

  if (p === '/api/debug/browser') {
    try {
      const { chromium } = await import('playwright-core');
      const b = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
      const ctx = await b.newContext({ userAgent: UA });
      const page = await ctx.newPage();
      await page.goto('https://vidrock.net/movie/550', { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(4000);
      const title = await page.title().catch(() => '');
      const txt = await page.evaluate(async () => {
        try { const r = await fetch('/api/movie/550', { headers: { Accept: 'application/json' } }); return r.status + ' ' + (await r.text()).slice(0, 60); }
        catch (e) { return 'ERR ' + e.message; }
      }).catch((e) => 'EVAL ' + e.message);
      await b.close();
      return json(res, 200, { ok: true, title, txt });
    } catch (e) {
      return json(res, 200, { ok: false, err: String(e).slice(0, 400) });
    }
  }

  if (p === '/api/health') {
    return json(res, 200, {
      ok: true, providers: [...providers, ...background].map(({id,name}) => ({id,name})),
      gapFiller: { id: vidcore.id, name: vidcore.name, available: await vidcore.available() },
      playback: { nativeHdPlaylists: true, originalAudio: true, providerUpdates: true, providerDiagnostics: true },
      cache: cacheStats(), prefetch: prefetch.stats(), parties: parties.stats(),
      temporarySubtitles: subs.stats(), uptime: Math.round(process.uptime()),
    });
  }

  if (p === '/api/providers') return json(res, 200, {
    providers: [...providers, ...background].map(({id,name}) => ({id,name,background:background.some(p => p.id === id)})),
  });

  if (p === '/api/search') {
    const q = (url.searchParams.get('q') || '').trim();
    if (!q) return json(res, 200, { results: [] });
    const d = await tmdb('/search/multi', { query: q, include_adult: 'false', page: url.searchParams.get('page') || 1 });
    const results = (d.results || []).filter((r) => r.media_type === 'movie' || r.media_type === 'tv').map(mapItem);
    return json(res, 200, { results });
  }

  if (p === '/api/home') {
    const data = await cached('home', TTL.home, async () => {
      const [trend, movies, tv, top] = await Promise.all([
        tmdb('/trending/all/week'),
        tmdb('/trending/movie/week'),
        tmdb('/trending/tv/week'),
        tmdb('/movie/top_rated'),
      ]);
      const rows = [
        { title: 'Trending now', items: (trend.results || []).filter((r) => r.media_type === 'movie' || r.media_type === 'tv').map(mapItem) },
        { title: 'Movies', items: (movies.results || []).map(mapItem) },
        { title: 'Series', items: (tv.results || []).map(mapItem) },
        { title: 'Top rated films', items: (top.results || []).map(mapItem) },
      ];
      const heroSrc = rows[0].items.find((i) => i.backdrop && i.overview && i.rating && i.rating >= 6.5) || rows[0].items[0];
      return { hero: heroSrc, rows };
    });
    return json(res, 200, data);
  }

  if (p === '/api/browse' || p === '/api/anime') {
    const type = url.searchParams.get('type') === 'tv' ? 'tv' : 'movie';
    const page = Number(url.searchParams.get('page') || 1);
    if (!Number.isInteger(page) || page < 1 || page > 500) return json(res, 400, {error:'Invalid page'});
    const filters = p === '/api/anime'
      ? { with_genres: 16, with_original_language: 'ja', include_adult: false }
      : { 'vote_count.gte': 50 };
    const d = await tmdb(`/discover/${type}`, { sort_by: 'popularity.desc', page, ...filters });
    const items = (d.results || []).map((r) => mapItem({ ...r, media_type: type }));
    return json(res, 200, { items, page, pages: Math.min(500,d.total_pages || 1) });
  }

  if (p === '/api/title') {
    const type = url.searchParams.get('type') === 'tv' ? 'tv' : 'movie';
    const id = url.searchParams.get('id');
    const d = await tmdb(`/${type}/${id}`);
    return json(res, 200, {
      id: d.id, type,
      title: d.title || d.name,
      year: (d.release_date || d.first_air_date || '').slice(0, 4),
      poster: d.poster_path, backdrop: d.backdrop_path,
      rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
      overview: d.overview || '',
      runtime: d.runtime || (d.episode_run_time && d.episode_run_time[0]) || null,
      genres: (d.genres || []).map((g) => g.name),
      original_language: d.original_language || null,
      original_language_name: langName(d.original_language),
      seasons: (d.seasons || []).map((s) => ({ n: s.season_number, episodes: s.episode_count, name: s.name })),
    });
  }

  if (p === '/api/season') {
    const id = url.searchParams.get('id');
    const n = url.searchParams.get('n') || '1';
    const d = await tmdb(`/tv/${id}/season/${n}`);
    return json(res, 200, {
      episodes: (d.episodes || []).map((e) => ({
        n: e.episode_number, title: e.name, overview: e.overview || '',
        still: e.still_path, runtime: e.runtime, air: e.air_date,
      })),
    });
  }

  if (p === '/api/captions') {
    const type = url.searchParams.get('type') === 'tv' ? 'tv' : 'movie';
    const tmdbId = url.searchParams.get('tmdb');
    const season = Number(url.searchParams.get('season') || 1);
    const episode = Number(url.searchParams.get('episode') || 1);
    const orig = url.searchParams.get('orig') || null;
    // captions ride along with resolve (cached), so this is instant after the first hit
    const r = await resolveEverything({ type, tmdbId, season, episode, orig });
    let caps = r.captions;
    if (!caps.length) {
      // the first pass was cut short or a caption host was down: do one fresh pass
      const again = await resolveEverything({ type, tmdbId, season, episode, orig }, { force: true, budgetMs: 3000 });
      caps = again.captions;
      if (!caps.length) {
        caps = await collectCaptions(providers, { type, tmdbId, season, episode, originalName: langName(orig) || orig }, subFor);
      }
    }
    if (!caps.length) {
      // providers ship nothing for this title: pull a temporary subtitle from online
      const extra = await withTimeout(subs.ensure({ type, tmdbId, season, episode, orig }, { langs: [orig || 'en', 'en'] }), 6000, []);
      if (extra.length) {
        caps = extra;
        const hit = get(resolveKey({ type, tmdbId, season, episode, orig }));
        if (hit) {
          const raw = extra.map((e) => ({ language: e.language, code: e.code, url: e.raw, type: 'vtt', origin: null }));
          set(resolveKey({ type, tmdbId, season, episode, orig }), {
            ...hit,
            captions: [...hit.captions, ...extra],
            streams: hit.streams.map((s) => ({ ...s, captions: [...(s.captions || []), ...raw] })),
          }, TTL.resolve);
        }
      }
    }
    return json(res, 200, { captions: caps, available: caps.length > 0, temporary: caps.some((c) => c.temporary) });
  }

  if (p === '/api/resolve') {
    const type = url.searchParams.get('type') === 'tv' ? 'tv' : 'movie';
    const tmdbId = url.searchParams.get('tmdb');
    const season = Number(url.searchParams.get('season') || 1);
    const episode = Number(url.searchParams.get('episode') || 1);
    const orig = url.searchParams.get('orig') || null;

    if (tmdbId === '0') {
      const test = {
        provider: 'test', providerName: 'Test', server: 'Mux', key: 'test:hls', kind: 'hls',
        url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
        play_url: proxyFor('https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', null),
        quality: '1080', height: 1080, codec: 'h264', size: null, language: null, original: null, captions: [],
      };
      return json(res, 200, { streams: [test], captions: [], original: null, errors: [], cached: false, timings: { total: 0 } });
    }

    const ctx = { type, tmdbId, season, episode, orig };
    const key = resolveKey(ctx);
    if (url.searchParams.has('after')) {
      const after = Number(url.searchParams.get('after'));
      if (!Number.isSafeInteger(after) || after < 0) return json(res, 400, {error:'Invalid update cursor'});
      const fresh = await updates.since(ctx, key, after, res);
      if (!res.destroyed) json(res, 200, fresh);
      return;
    }
    const result = await resolveEverything(ctx, {
      complete: url.searchParams.get('complete') === '1',
    });

    // warm the next episode while the user is still on this one
    if (type === 'tv' && episode < 200 && !result.cached && (!ON_RENDER || process.env.PREFETCH_NEXT === '1')) {
      setTimeout(() => {
        resolveEverything({ type, tmdbId, season, episode: episode + 1, orig })
          .then((r) => console.log('[prefetch]', tmdbId, season, episode + 1, '->', r.streams.length, 'streams'))
          .catch((e) => console.log('[prefetch] failed', e.message));
      }, 1000);
    }
    // Caption refreshes and speculative episode prefetches do not open
    // extra browsers. Only a playback request starts these shared checks.
    return json(res, 200, updates.start(key, result));
  }

  if (p === '/api/probe') {
    let target = url.searchParams.get('url');
    if (!target) return json(res, 400, { error: 'url required' });
    if (target.startsWith('/')) target = `http://127.0.0.1:${PORT}${target}`;
    const want = Math.min(2_000_000, Math.max(32_768, Number(url.searchParams.get('bytes') || 262144)));
    const t0 = Date.now();
    try {
      const org = url.searchParams.get('o') || originFor(target);
      const r = await fetch(target, {
        headers: { 'User-Agent': UA, Range: `bytes=0-${want - 1}`, ...(org ? { Referer: org + '/', Origin: org } : {}) },
        signal: AbortSignal.timeout(4000),
      });
      if (!r.body) return json(res, 200, { ok: false, status: r.status, ms: Date.now() - t0 });
      let n = 0;
      const reader = r.body.getReader();
      let first = null;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (first === null) first = Date.now() - t0;
        n += value.length;
        if (n >= want) { reader.cancel().catch(() => {}); break; }
      }
      const total = Math.max(1, Date.now() - t0);
      return json(res, 200, { ok: r.ok, status: r.status, ttfb: first, bytes: n, ms: total, kbps: Math.round(n / total) });
    } catch (e) {
      return json(res, 200, { ok: false, error: String(e.message || e), ms: Date.now() - t0 });
    }
  }

  if (p.startsWith('/api/sub/file/')) {
    const name = decodeURIComponent(p.slice('/api/sub/file/'.length));
    const fp = subs.filePath(name);
    if (!fp) { res.writeHead(400, cors); return res.end('bad name'); }
    try {
      const txt = await fs.promises.readFile(fp, 'utf8');
      res.writeHead(200, { ...cors, 'content-type': 'text/vtt; charset=utf-8', 'cache-control': 'private, max-age=300' });
      return res.end(req.method === 'HEAD' ? undefined : txt);
    } catch {
      res.writeHead(404, cors); return res.end('gone');
    }
  }

  if (p === '/api/sub/release') {
    const name = url.searchParams.get('name') || '';
    return json(res, 200, { released: subs.release(name) });
  }

  if (p === '/api/sub') {
    const target = url.searchParams.get('url');
    if (!target) return json(res, 400, { error: 'url required' });
    try {
      const org = url.searchParams.get('o') || originFor(target);
      const vtt = await cached('sub:' + target, TTL.subs, async () => {
        const r = await fetch(target, {
          headers: { 'User-Agent': UA, ...(org ? { Referer: org + '/', Origin: org } : { Referer: 'https://vidlink.pro/' }) },
          signal: AbortSignal.timeout(8000),
        });
        if (!r.ok) throw new Error('sub ' + r.status);
        let txt = await r.text();
        if (!/^WEBVTT/.test(txt.trim())) {
          txt = 'WEBVTT\n\n' + txt
            .replace(/\r/g, '')
            .replace(/^\uFEFF/, '')
            .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
        }
        return txt;
      });
      res.writeHead(200, { 'content-type': 'text/vtt; charset=utf-8', 'cache-control': 'private, max-age=86400', ...cors });
      return res.end(req.method === 'HEAD' ? undefined : vtt);
    } catch (e) {
      res.writeHead(502, cors); return res.end('');
    }
  }

  if (p === '/api/proxy') {
    const target = url.searchParams.get('url');
    if (!target) { res.writeHead(400, cors); return res.end('url required'); }
    try {
      const org = url.searchParams.get('o') || originFor(target);
      const headers = { 'User-Agent': UA, ...(org ? { Referer: org + '/', Origin: org } : {}) };
      if (req.headers.range) headers.Range = req.headers.range;

      // media segment from a playlist we proxied: serve from the prefetch buffer
      const pl = url.searchParams.get('pl');
      const idx = Number(url.searchParams.get('i'));
      if (pl && playlists.has(pl) && Number.isInteger(idx) && req.method === 'GET' && !req.headers.range) {
        const plist = playlists.get(pl);
        const segment = plist.segs[idx] === target && await prefetch.get(target, plist.headers, plist.segs.slice(idx + 1, idx + 3));
        if (segment) {
          const type = /\.ts(\?|$)/i.test(target) ? 'video/mp2t' : /\.m4s(\?|$)/i.test(target) ? 'video/iso.segment' : 'application/octet-stream';
          return relayMedia(req, res, segment, 'private, max-age=60', type);
        }
      }

      const r = await fetch(target, { headers, method: req.method === 'HEAD' ? 'HEAD' : 'GET' });
      const ct = r.headers.get('content-type') || '';
      if (req.method !== 'HEAD' && (/mpegurl/i.test(ct) || /\.m3u8(\?|$)/i.test(target))) {
        let txt = await r.text();
        if (url.searchParams.get('min_hd') === '1') {
          txt = nativeHdMaster(txt);
          if (txt === null) {
            res.writeHead(406, { ...cors, 'cache-control':'no-store' });
            return res.end('No Full HD variant in this playlist');
          }
        }
        const o = org ? `&o=${encodeURIComponent(org)}` : '';
        const media = /#EXTINF/.test(txt) && !/#EXT-X-BYTERANGE/.test(txt) && !headers.Range;
        const segs = [];
        const plId = media ? Math.random().toString(36).slice(2, 10) : '';
        txt = txt.split(/\r?\n/).map((line) => {
          const t = line.trim();
          if (!t) return line;
          if (t.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_m, u) => `URI="/api/proxy?url=${encodeURIComponent(new URL(u, target).href)}${o}"`);
          const abs = new URL(t, target).href;
          if (!media) return '/api/proxy?url=' + encodeURIComponent(abs) + o;
          const i = segs.push(abs) - 1;
          return `/api/proxy?url=${encodeURIComponent(abs)}${o}&pl=${plId}&i=${i}`;
        }).join('\n');
        if (media) {
          playlists.set(plId, { segs, headers, at: Date.now() });
          if (playlists.size > 60) playlists.delete(playlists.keys().next().value);
        }
        res.writeHead(200, { ...cors, 'content-type': 'application/vnd.apple.mpegurl', 'cache-control': 'no-store' });
        return res.end(txt);
      }
      return relayMedia(req, res, r, 'no-store');
    } catch (e) {
      res.writeHead(502, cors); return res.end(String(e.message || e));
    }
  }

  return json(res, 404, { error: 'not found' });
}

const viewers = presence({
  verifier: process.env.VIEWER_TOKEN_SHA256 ?? fs.readFileSync(path.join(HERE, 'owner.sha256'),'utf8').trim(),
  origins: process.env.VIEWER_ORIGINS, local: !ON_RENDER,
});
const expireViewers = setInterval(viewers.sweep, 15_000);
expireViewers.unref();

// ---------- static ----------
export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  // These routes have their own access rules. Never apply the public API's wildcard CORS.
  if (url.pathname === '/api/presence' || url.pathname === '/api/owner/viewers')
    return viewers.handle(req,res,url.pathname);
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  if (url.pathname.startsWith('/dash/')) return serveDash(req, res, url);
  if (url.pathname.startsWith('/api/')) {
    try { await api(req, res, url); }
    catch (e) { try { json(res, 500, { error: String(e.message || e) }); } catch {} }
    return;
  }
  let file = path.join(DIST, decodeURIComponent(url.pathname));
  if (!file.startsWith(DIST)) { res.writeHead(403); return res.end(); }
  try {
    let st = await fs.promises.stat(file);
    if (st.isDirectory()) { file = path.join(file, 'index.html'); st = await fs.promises.stat(file); }
  } catch {
    file = path.join(DIST, 'index.html');
  }
  try {
    const ext = path.extname(file);
    const st = await fs.promises.stat(file);
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'content-length': st.size,
      'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
    });
    fs.createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404); res.end('not found');
  }
});

server.once('close', () => clearInterval(expireViewers));
const parties = attachParties(server);
server.listen(PORT, () => console.log(`Vesper server on http://localhost:${server.address().port}`));
setInterval(() => subs.sweep(), 10 * 60_000).unref?.();

// ---------- warm-up (background) ----------
if (process.env.WARMUP !== '0') (async () => {
  const warm = providers.find((p) => p.id === 'vidlink')?.warm;
  try { if (warm) await warm(); } catch {}
  // open TLS connections + fill the first caches so the first real click is fast
  withTimeout(tmdb('/trending/all/week'), 4000);
  withTimeout(fetch('https://vidrock.net/', { headers: { 'User-Agent': UA } }), 4000);
})().catch(() => {});
