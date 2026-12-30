// vidrock.net — JSON API of server names, each URL AES-GCM encrypted client-side.
// Key + scheme lifted from their bundle: base64url → iv(12) ‖ ciphertext ‖ tag(16).
// Streams come back in ~1s; subtitles come from a separate host that is often slow,
// so they are fetched on their own (short deadline) and never block playback.
import crypto from 'node:crypto';
import { codeOf } from '../captions.mjs';

export const id = 'vidrock';
export const name = 'VidRock';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const KEY = Buffer.from('7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f', 'hex');

function decrypt(token) {
  let s = String(token).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const buf = Buffer.from(s, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(buf.length - 16));
  return Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]).toString('utf8');
}

export async function captions({ type, tmdbId, season = 1, episode = 1 }) {
  const path = type === 'tv' ? `/v2/tv/${tmdbId}/${season}/${episode}` : `/v2/movie/${tmdbId}`;
  try {
    const r = await fetch('https://sub.vdrk.site' + path, {
      headers: { 'User-Agent': UA, Referer: 'https://vidrock.net/' },
      signal: AbortSignal.timeout(1800),
    });
    if (!r.ok) return [];
    const text = await r.text();
    if (!text.trim().startsWith('[')) return [];        // 5xx html from cloudflare
    const list = JSON.parse(text);
    return (Array.isArray(list) ? list : [])
      .filter((s) => s && (s.file || s.url))
      .map((s) => {
        const language = s.label || s.language || 'Unknown';
        return { language, code: codeOf(language), url: s.file || s.url, type: 'vtt', origin: 'https://vidrock.net' };
      });
  } catch {
    return [];
  }
}

// Cloudflare challenges datacenter IPs on the JSON API. A headless Chromium solves the
// challenge once and then fetches the JSON from inside the page.
let browserBusy = false;
async function browserFetch(path) {
  if (browserBusy) return null;
  browserBusy = true;
  let b = null;
  try {
    const { chromium } = await import('playwright-core');
    // low-memory flags: this has to fit next to the server on a 512 MB instance
    b = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--single-process', '--no-zygote', '--disable-extensions'],
    });
    const ctx = await b.newContext({ userAgent: UA, viewport: { width: 800, height: 600 } });
    const page = await ctx.newPage();
    await page.route('**/*', (route) => (['image', 'font', 'stylesheet', 'media'].includes(route.request().resourceType()) ? route.abort() : route.continue()));
    await page.goto('https://vidrock.net/', { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
    for (let i = 0; i < 14; i++) {
      const title = await page.title().catch(() => '');
      if (!/just a moment/i.test(title)) break;
      await page.waitForTimeout(700);
    }
    const txt = await page.evaluate(async (p) => {
      try {
        const r = await fetch(p, { headers: { Accept: 'application/json' } });
        return r.ok ? await r.text() : '';
      } catch { return ''; }
    }, path);
    return txt && txt.startsWith('{') ? JSON.parse(txt) : null;
  } catch {
    return null;
  } finally {
    if (b) await b.close().catch(() => {});
    browserBusy = false;
  }
}

export async function resolve({ type, tmdbId, season = 1, episode = 1 }) {
  const path = type === 'tv' ? `/api/tv/${tmdbId}/${season}/${episode}` : `/api/movie/${tmdbId}`;
  const referer = type === 'tv'
    ? `https://vidrock.net/tv/${tmdbId}/${season}/${episode}`
    : `https://vidrock.net/movie/${tmdbId}`;
  const apiRes = await fetch('https://vidrock.net' + path, {
    headers: {
      'User-Agent': UA,
      Referer: referer,
      Origin: 'https://vidrock.net',
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Sec-Fetch-Site': 'same-origin',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Dest': 'empty',
      'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="24"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': '"Windows"',
    },
    signal: AbortSignal.timeout(6000),
  });
  let data = null;
  if (apiRes.ok) {
    data = await apiRes.json();
  } else {
    // datacenter IPs (Render, Fly…) get a Cloudflare challenge; a real browser solves it
    data = await browserFetch(path);
    if (!data) throw new Error('vidrock api ' + apiRes.status);
  }

  const streams = [];
  for (const [server, v] of Object.entries(data || {})) {
    if (!v || !v.url) continue;
    let url;
    try { url = decrypt(v.url); } catch { continue; }
    if (!/^https?:\/\//.test(url)) continue;
    const lang = v.language || v.language_code || null;
    streams.push({
      key: `vidrock:${server}`,
      provider: id, providerName: name,
      server,
      kind: v.type === 'mp4' ? 'file' : 'hls',
      url,
      quality: null,          // hls master → resolved by quality probe / hls.js
      codec: null,
      size: null,
      language: lang,
      language_code: v.language_code || (lang ? codeOf(lang) : null),
      origin: 'https://vidrock.net',
      captions: [],
    });
  }
  return { streams };
}
