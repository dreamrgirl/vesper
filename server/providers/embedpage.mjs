// Generic embed-site resolver: loads the provider's player page in headless Chromium and
// captures the media manifest it asks for (m3u8 / mpd / mp4). Works for sites that keep
// their stream behind a JS player and a Cloudflare challenge (vidfast, videasy, vixsrc…).
//
// One browser at a time, low-memory flags, closed right after — the same pattern the
// VidRock fallback uses, so it fits the 512 MB Render instance.
import { parseMaster } from '../quality.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let busy = false;

async function launch() {
  const { chromium } = await import('playwright-core');
  for (const opts of [
    { headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--single-process', '--no-zygote', '--autoplay-policy=no-user-gesture-required', '--mute-audio'] },
    { channel: 'chrome', headless: true, args: ['--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required', '--mute-audio'] },
  ]) {
    try { return await chromium.launch(opts); } catch { /* next */ }
  }
  return null;
}

/**
 * @param {{id:string,name:string,base:string,page:(ctx:object)=>string}} def
 */
export function makeProvider(def) {
  return {
    id: def.id,
    name: def.name,
    resolve: async (ctx) => {
      if (busy) return { streams: [] };
      busy = true;
      let browser = null;
      try {
        browser = await launch();
        if (!browser) return { streams: [] };
        const page = await browser.newPage({ userAgent: UA, viewport: { width: 1280, height: 720 } });
        await page.route('**/*', (route) => {
          const t = route.request().resourceType();
          return ['image', 'font', 'stylesheet'].includes(t) ? route.abort() : route.continue();
        });

        let found = null;
        const onReq = (req) => {
          const u = req.url();
          if (found) return;
          if (/\.(m3u8|mpd)(\?|$)/i.test(u) && !/\.(ts|m4s)(\?|$)/i.test(u)) found = { url: u, kind: /\.mpd/i.test(u) ? 'dash' : 'hls' };
        };
        page.on('request', onReq);

        const target = def.page(ctx);
        await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});

        // some players need a nudge to start
        for (let i = 0; i < 40 && !found; i++) {
          await page.waitForTimeout(500);
          if (i === 6 || i === 14) {
            await page.evaluate(() => {
              const v = document.querySelector('video');
              if (v) { v.muted = true; v.play?.().catch(() => {}); }
              const btn = [...document.querySelectorAll('a,button,[role=button]')].find((b) => /^play$/i.test((b.textContent || '').trim()) || /\/watch\//.test(b.getAttribute('href') || '') || /play/i.test(b.getAttribute('aria-label') || ''));
              btn?.click?.();
            }).catch(() => {});
          }
        }
        if (!found) return { streams: [] };

        // read the quality from the master so the stream is ranked correctly
        let width = null, height = null, bandwidth = null;
        if (found.kind === 'hls') {
          try {
            const r = await fetch(found.url, { headers: { 'User-Agent': UA, Referer: def.base + '/' }, signal: AbortSignal.timeout(6000) });
            if (r.ok) { const q = parseMaster(await r.text()); width = q.width || null; height = q.height || null; bandwidth = q.bandwidth || null; }
          } catch { /* keep null */ }
        }

        return {
          streams: [{
            key: `${def.id}:main`,
            provider: def.id,
            providerName: def.name,
            server: def.server || 'main',
            kind: found.kind,
            url: found.url,
            quality: height ? String(height) : null,
            width, height, bandwidth,
            codec: null, size: null,
            language: null, language_code: null,
            origin: def.base,
            captions: [],
          }],
        };
      } catch {
        return { streams: [] };
      } finally {
        if (browser) await browser.close().catch(() => {});
        busy = false;
      }
    },
  };
}
