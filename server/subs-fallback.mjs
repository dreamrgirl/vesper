// Temporary subtitles for titles the providers ship none for.
//
// Pulls an SRT from OpenSubtitles' public REST search, converts it to VTT, keeps it on
// disk for the session and deletes it when the player is done (or after 6 h at the latest).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { cached } from './cache.mjs';
import { codeOf } from './captions.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(HERE, '..', '.subcache');
const MAX_AGE = 6 * 3600_000;        // hard cap: a forgotten file is removed after 6 h
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const H = { 'User-Agent': UA, 'X-User-Agent': 'TemporaryUserAgent' };
const TMDB_KEY = process.env.TMDB_KEY || '4e44d9029b1270a757cddc766a1bcb63';

// ISO 639-1 -> OpenSubtitles 3-letter id
const OS = { en: 'eng', hi: 'hin', es: 'spa', fr: 'fre', de: 'ger', ja: 'jpn', ko: 'kor', zh: 'chi', ar: 'ara', pt: 'por', ru: 'rus', it: 'ita', ta: 'tam', te: 'tel', ml: 'mal', bn: 'ben', id: 'ind', ms: 'may', th: 'tha', tr: 'tur', nl: 'dut', pl: 'pol', sv: 'swe', no: 'nor', da: 'dan', fi: 'fin', cs: 'cze', el: 'gre', he: 'heb', uk: 'ukr', vi: 'vie', fa: 'per', ro: 'rum', hu: 'hun' };

const NAME = /^[a-z0-9][a-z0-9._-]{3,80}\.vtt$/i;

function dir() { fs.mkdirSync(DIR, { recursive: true }); return DIR; }
export function filePath(name) { return NAME.test(name) ? path.join(DIR, name) : null; }

export function sweep() {
  try {
    for (const f of fs.readdirSync(DIR)) {
      const p = path.join(DIR, f);
      const st = fs.statSync(p);
      if (Date.now() - st.mtimeMs > MAX_AGE) fs.unlinkSync(p);
    }
  } catch { /* dir may not exist yet */ }
}

export function release(name) {
  const p = filePath(name);
  if (!p) return false;
  try { fs.unlinkSync(p); return true; } catch { return false; }
}

const keyFor = ({ type, tmdbId, season = 1, episode = 1 }, code) =>
  `${tmdbId}-${type}${type === 'tv' ? `-s${season}e${episode}` : ''}-${code}.vtt`;

async function imdbId(type, tmdbId) {
  return cached(`imdb:${type}:${tmdbId}`, 24 * 3600_000, async () => {
    try {
      const r = await fetch(`https://api.themoviedb.org/3/${type}/${tmdbId}/external_ids?api_key=${TMDB_KEY}`, { signal: AbortSignal.timeout(6000) });
      const j = await r.json();
      return j.imdb_id || null;
    } catch { return null; }
  });
}

function toVtt(srt) {
  const cues = srt.replace(/\r/g, '').replace(/^\uFEFF/, '').trim().split(/\n{2,}/).map((block) => {
    const lines = block.split('\n');
    if (/^\d+$/.test(lines[0] || '')) lines.shift();
    const time = lines[0] || '';
    if (!time.includes('-->')) return '';
    const body = lines.slice(1).join('\n');
    if (/opensubtitles|advertise your product|support us and become vip/i.test(body)) return '';   // their ad cue
    return time.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2') + '\n' + body;
  }).filter(Boolean);
  return 'WEBVTT\n\n' + cues.join('\n\n') + '\n';
}

async function search(imdb, type, season, episode, osLang) {
  const id = String(imdb).replace(/^tt/, '');
  const q = type === 'tv'
    ? `https://rest.opensubtitles.org/search/episode-${episode}/season-${season}/imdbid-${id}/sublanguageid-${osLang}`
    : `https://rest.opensubtitles.org/search/imdbid-${id}/sublanguageid-${osLang}`;
  const r = await fetch(q, { headers: H, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return [];
  const list = await r.json().catch(() => []);
  return (Array.isArray(list) ? list : [])
    .filter((s) => s && s.SubDownloadLink && /srt|vtt/i.test(s.SubFormat || 'srt'))
    .sort((a, b) => Number(b.SubDownloadsCnt || 0) - Number(a.SubDownloadsCnt || 0))
    .slice(0, 4);
}

async function download(link) {
  const r = await fetch(link, { headers: H, signal: AbortSignal.timeout(15000) });
  if (!r.ok) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  const text = buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8');
  return /WEBVTT/.test(text.slice(0, 20)) ? text : toVtt(text);
}

/**
 * Make sure a subtitle exists on disk for this title. Returns caption entries whose
 * `url` is already a local endpoint. `temporary: true` marks them for auto-cleanup.
 */
export async function ensure(ctx, { langs = [] } = {}) {
  const imdb = await imdbId(ctx.type, ctx.tmdbId);
  if (!imdb) return [];
  dir();
  sweep();

  const wanted = [...new Set(langs.filter(Boolean))].slice(0, 2);
  if (!wanted.length) wanted.push('en');

  const out = [];
  for (const code of wanted) {
    const name = keyFor(ctx, code);
    const file = path.join(DIR, name);
    const osLang = OS[code] || 'eng';
    const label = cached ? null : null;
    try {
      if (!fs.existsSync(file)) {
        const hits = await search(imdb, ctx.type, ctx.season, ctx.episode, osLang);
        let saved = false;
        for (const h of hits) {
          const vtt = await download(h.SubDownloadLink).catch(() => null);
          if (vtt && vtt.length > 40) { fs.writeFileSync(file, vtt); saved = true; break; }
        }
        if (!saved) continue;
      } else {
        fs.utimesSync(file, new Date(), new Date());
      }
      out.push({
        language: LANGUAGE[code] || code,
        code,
        url: `/api/sub/file/${name}`,
        raw: `/api/sub/file/${name}`,
        type: 'vtt',
        source: 'opensubtitles',
        temporary: true,
        default: false,
      });
    } catch { /* try the next language */ }
  }
  return out;
}

const LANGUAGE = { en: 'English', hi: 'Hindi', es: 'Spanish', fr: 'French', de: 'German', ja: 'Japanese', ko: 'Korean', zh: 'Chinese', ar: 'Arabic', pt: 'Portuguese', ru: 'Russian', it: 'Italian', ta: 'Tamil', te: 'Telugu', ml: 'Malayalam', bn: 'Bengali', id: 'Indonesian', ms: 'Malay', th: 'Thai', tr: 'Turkish', nl: 'Dutch', pl: 'Polish', sv: 'Swedish', no: 'Norwegian', da: 'Danish', fi: 'Finnish', cs: 'Czech', el: 'Greek', he: 'Hebrew', uk: 'Ukrainian', vi: 'Vietnamese', fa: 'Persian', ro: 'Romanian', hu: 'Hungarian' };

export function stats() {
  try {
    const files = fs.readdirSync(DIR);
    return { files: files.length, mb: +(files.reduce((n, f) => n + fs.statSync(path.join(DIR, f)).size, 0) / 1048576).toFixed(2) };
  } catch { return { files: 0, mb: 0 }; }
}
