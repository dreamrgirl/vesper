// vidlink.pro — encodes the TMDB id with their own wasm helper, then asks their API.
// The API answers per X-Playback-Environment: `dash-hevc` returns a DASH manifest plus a
// cookie header (what their web player uses); `hls` returns signed mp4s on a CDN that
// rate-limits hard. We ask for DASH first and only fall back to mp4 if DASH is missing.
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import _sodium from 'libsodium-wrappers-sumo';
import { createSession } from '../dash.mjs';
import { codeOf } from '../captions.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const id = 'vidlink';
export const name = 'VidLink';

let ready = null;

async function boot() {
  await _sodium.ready;
  globalThis.window = globalThis;
  globalThis.sodium = _sodium;
  vm.runInThisContext(fs.readFileSync(path.join(HERE, '..', 'adv', 'vlscript.js'), 'utf8'), { filename: 'vlscript.js' });
  const go = new globalThis.Dm();
  const wasm = fs.readFileSync(path.join(HERE, '..', 'adv', 'fu.wasm'));
  const { instance } = await WebAssembly.instantiate(wasm, go.importObject);
  go.run(instance).catch(() => {});
  await new Promise((r) => setTimeout(r, 400));
  if (typeof globalThis.getAdv !== 'function') throw new Error('vidlink encoder failed to boot');
}

export async function warm() {
  if (!ready) ready = boot();
  await ready;
  return encodeId('550');
}

async function encodeId(tmdbId) {
  if (!ready) ready = boot();
  await ready;
  const enc = globalThis.getAdv(String(tmdbId));
  if (!enc) throw new Error('vidlink: could not encode id ' + tmdbId);
  return enc;
}

async function api(pathname, referer, env) {
  const res = await fetch('https://vidlink.pro' + pathname, {
    headers: {
      'User-Agent': UA,
      'X-Playback-Environment': env,
      Referer: referer,
      Origin: 'https://vidlink.pro',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error('vidlink api ' + res.status);
  const txt = await res.text();
  if (!txt || txt === 'null') return null;
  return JSON.parse(txt);
}

const captionsOf = (stream) =>
  (stream?.captions || [])
    .filter((c) => c && c.url)
    .map((c) => {
      const language = c.language || 'Unknown';
      return { language, code: codeOf(language), url: c.url, type: (c.type || 'srt').toLowerCase(), origin: 'https://vidlink.pro' };
    });

export async function resolve({ type, tmdbId, season = 1, episode = 1 }) {
  const enc = await encodeId(tmdbId);
  const referer = type === 'tv'
    ? `https://vidlink.pro/tv/${tmdbId}/${season}/${episode}`
    : `https://vidlink.pro/movie/${tmdbId}`;
  const pathname = type === 'tv'
    ? `/api/b/tv/${enc}/${season}/${episode}?multiLang=1`
    : `/api/b/movie/${enc}?multiLang=1`;

  let dashData = await api(pathname, referer, 'dash-hevc').catch(() => null);
  let fileData = null;
  if (!dashData?.stream?.playlist) fileData = await api(pathname, referer, 'hls').catch(() => null);

  const streams = [];
  let captions = [];

  if (dashData?.stream?.playlist) {
    const s = dashData.stream;
    const meta = s.playbackMetadata || {};
    captions = captionsOf(s);
    const { url } = createSession(s.playlist, s.playlistHeaders || {});
    const lang = s.language || meta.language || s.language_code || meta.language_code || null;
    const height = Math.max(0, ...(Array.isArray(meta.resolutions) ? meta.resolutions : [])
      .map(value => Number.parseInt(value, 10)).filter(Number.isFinite)) || null;
    streams.push({
      key: 'vidlink:dash',
      provider: id, providerName: name,
      server: 'Vault',
      kind: 'dash',
      url,
      quality: height ? String(height) : null,
      height,
      codec: meta.codecName || null,
      size: meta.size ? Number(meta.size) : null,
      origin: 'https://vidlink.pro',
      language: lang,
      language_code: lang ? codeOf(lang) : null,
      captions: [],
    });
  }

  if (fileData?.stream) {
    const s = fileData.stream;
    const caps = captionsOf(s);
    if (!captions.length) captions = caps;
    for (const [label, v] of Object.entries(s.qualities || {})) {
      if (!v || !v.url) continue;
      // their catalogue sometimes lists html pages from a download site instead of a file
      if (!/\.(mp4|m3u8)(\?|$)/i.test(v.url)) continue;
      const lang = v.language || v.language_code || v.playbackMetadata?.language ||
        s.language || s.language_code || s.playbackMetadata?.language || null;
      streams.push({
        key: `vidlink:file:${label}`,
        provider: id, providerName: name,
        server: `${label}p`,
        kind: s.type === 'hls' ? 'hls' : 'file',
        url: v.url,
        quality: label,
        height: Number(label) || null,
        codec: v.codecName || null,
        size: v.size ? Number(v.size) : null,
        origin: 'https://vidlink.pro',
        language: lang,
        language_code: v.language_code || (lang ? codeOf(lang) : null),
        captions: [],
      });
    }
  }

  return { streams, captions };
}
