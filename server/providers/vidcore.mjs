// vidcore.to — the only live source that carries 1080p/2160p for titles vidrock caps at
// 720/800p. Their API is behind a Cloudflare bot wall and the manifest URL is signed for
// a few minutes, so the URL has to be minted by a real browser session. We do that with
// the locally installed Chrome (playwright-core, no browser download) and only when the
// fast providers could not offer 1080p.
import { createRequire } from 'node:module';
import { parseMaster } from '../quality.mjs';

export const id = 'vidcore';
export const name = 'VidCore';
export const SLOW = true;             // may take ~15 s; used as a background filler

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let pw = null;
let browser = null;
let unavailable = false;

async function loadPlaywright() {
  if (pw) return pw;
  try {
    const require = createRequire(import.meta.url);
    pw = require('playwright-core');
    return pw;
  } catch {
    unavailable = true;
    return null;
  }
}

export async function available() {
  if (unavailable) return false;
  return !!(await loadPlaywright());
}

async function getBrowser() {
  if (browser && browser.isConnected()) return browser;
  const p = await loadPlaywright();
  if (!p) return null;
  for (const channel of ['chrome', 'msedge', 'chromium']) {
    try {
      browser = await p.chromium.launch({ channel, headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--single-process', '--no-zygote'] });
      browser.on('disconnected', () => { browser = null; });
      return browser;
    } catch { /* try next channel */ }
  }
  unavailable = true;
  return null;
}

const positive = new Map();   // key -> { stream, exp }
const negative = new Map();   // key -> exp

export async function resolve({ type, tmdbId, season = 1, episode = 1 }) {
  const key = `${type}:${tmdbId}:${season}:${episode}`;
  const hit = positive.get(key);
  if (hit && hit.exp > Date.now()) return { streams: [hit.stream], captions: [] };
  if ((negative.get(key) || 0) > Date.now()) return { streams: [], captions: [] };

  const b = await getBrowser();
  if (!b) return { streams: [], captions: [] };

  const url = type === 'tv'
    ? `https://vidcore.to/tv/${tmdbId}/${season}/${episode}`
    : `https://vidcore.to/movie/${tmdbId}`;

  const ctx = await b.newContext({ userAgent: UA, viewport: { width: 1280, height: 720 } });
  ctx.setDefaultTimeout(30000);
  const page = await ctx.newPage();
  let found = '';
  try {
    await page.route('**/*', (route) => (['image', 'font', 'stylesheet'].includes(route.request().resourceType()) ? route.abort() : route.continue()));
    page.on('request', (r) => { if (!found && /master\.m3u8/.test(r.url())) found = r.url(); });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 40000 }).catch(() => {});
    for (let i = 0; i < 90 && !found; i++) await page.waitForTimeout(500);   // cloudflare can take a while
  } catch { /* fall through to negative cache */ }
  finally { await ctx.close().catch(() => {}); if (process.env.KEEP_BROWSER !== '1') { await browser?.close().catch(() => {}); browser = null; } }

  if (!found) {
    negative.set(key, Date.now() + 10 * 60_000);
    return { streams: [], captions: [] };
  }

  // the master is only valid a few minutes; good enough to start playback
  let height = null, width = null, bandwidth = null;
  try {
    const r = await fetch(found, { headers: { 'User-Agent': UA, Referer: 'https://vidcore.to/' }, signal: AbortSignal.timeout(6000) });
    if (r.ok) { const q = parseMaster(await r.text()); height = q.height || null; width = q.width || null; bandwidth = q.bandwidth || null; }
  } catch { /* keep null */ }

  const stream = {
    key: 'vidcore:hls',
    provider: id, providerName: name,
    server: 'HD',
    kind: 'hls',
    url: found,
    quality: height ? String(height) : null,
    height,
    width,
    bandwidth,
    codec: null,
    size: null,
    language: null,
    language_code: null,
    origin: 'https://vidcore.to',
    captions: [],
    expires_at: Math.floor(Date.now() / 1000) + 240,
  };
  positive.set(key, { stream, exp: Date.now() + 150_000 });
  return { streams: [stream], captions: [] };
}
