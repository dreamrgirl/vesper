// Optional provider lookups share one browser slot. Stop when a provider
// declines a request. Only return a coarse failure code, never page content,
// browser exceptions or upstream URLs.
import { parseMaster } from '../quality.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let busy = false;
const unavailable = (reason) => ({ streams: [], issue: reason });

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
export function makeProvider(def, openBrowser = launch) {
  return {
    id: def.id,
    name: def.name,
    resolve: async (ctx) => {
      if (busy) return unavailable('busy');
      busy = true;
      let browser = null;
      try {
        browser = await openBrowser();
        if (!browser) return unavailable('browser_unavailable');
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
        let response;
        try {
          response = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 25000 });
        } catch (error) {
          return unavailable(error?.name === 'TimeoutError' ? 'timeout' : 'navigation_failed');
        }
        if (!response) return unavailable('navigation_failed');
        if (!response.ok()) return unavailable('http_' + response.status());

        // some players need a nudge to start
        for (let i = 0; i < 40 && !found; i++) {
          await page.waitForTimeout(500);
          if (i === 6 || i === 14) {
            await page.evaluate(() => {
              const v = document.querySelector('video');
              if (v) { v.muted = true; v.play?.().catch(() => {}); }
              const btn = [...document.querySelectorAll('button,[role=button]')].find((b) => /play/i.test(b.getAttribute('aria-label') || b.className || b.textContent || ''));
              btn?.click?.();
            }).catch(() => {});
          }
        }
        if (!found) return unavailable('no_source');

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
        return unavailable(browser ? 'player_error' : 'browser_unavailable');
      } finally {
        if (browser) await browser.close().catch(() => {});
        busy = false;
      }
    },
  };
}
