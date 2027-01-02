// Share one browser slot. Stop on refusal and report only a short reason,
// never upstream page contents, exception messages or private URLs.
import { parseMaster } from '../quality.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let busy = false;
const unavailable = issue => ({ streams: [], issue });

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
 * @param {{id:string,name:string,base:string,page:(ctx:object)=>string,mode?:'watch'|'title',episodeButton?:Function}} def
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
          // Some catalogue apps wait for their page CSS before mounting the player.
          const skip = t === 'image' || t === 'font' || (t === 'stylesheet' && !def.mode);
          return skip ? route.abort() : route.continue();
        });

        const target = def.page(ctx);
        const expected = new URL(target);
        function onTarget() {
          const current = new URL(page.url());
          return current.origin === expected.origin && current.pathname === expected.pathname;
        }
        let started = def.mode !== 'title';
        let verificationError = false;
        if (def.mode) {
          page.on('pageerror', error => {
            if (/turnstile/i.test(error.name) || /\[Cloudflare Turnstile\]/i.test(error.message)) verificationError = true;
          });
        }
        let found = null;
        const onReq = (req) => {
          const u = req.url();
          if (found || !started || verificationError) return;
          if (def.mode) {
            // Ignore trailers in iframes and requests from other titles.
            if (!/^https?:\/\//i.test(u) || req.isNavigationRequest() || req.serviceWorker()) return;
            if (req.frame() !== page.mainFrame() || !onTarget()) return;
            const ext = /\.(m3u8|mpd)$/i.exec(new URL(u).pathname);
            if (ext) found = { url: u, kind: ext[1].toLowerCase() === 'mpd' ? 'dash' : 'hls' };
            return;
          }
          if (/\.(m3u8|mpd)(\?|$)/i.test(u) && !/\.(ts|m4s)(\?|$)/i.test(u)) found = { url: u, kind: /\.mpd/i.test(u) ? 'dash' : 'hls' };
        };
        page.on('request', onReq);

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
          if (def.mode) {
            if (found) break;
            if (verificationError) return unavailable('verification_error');
            // A watch page starts itself. On a details page only use its
            // visible Play button, never a trailer video or a promotion.
            if (!started && i >= 6 && i % 2 === 0) {
              if (!onTarget()) return unavailable('navigation_failed');
              const play = ctx.type === 'tv' && def.episodeButton
                ? await def.episodeButton(page, ctx)
                : page.getByRole('button', { name: /^play$/i }).first();
              if (!play || !await play.isVisible() || !await play.isEnabled({ timeout: 500 })) continue;
              if (verificationError) return unavailable('verification_error');
              if (!onTarget()) return unavailable('navigation_failed');
              // Requests can fire synchronously inside the click handler.
              started = true;
              await play.evaluate(button => button.click(), undefined, { timeout: 2500 });
            }
            continue;
          }
          if (i === 6 || i === 14) {
            await page.evaluate(() => {
              const v = document.querySelector('video');
              if (v) { v.muted = true; v.play?.().catch(() => {}); }
              const btn = [...document.querySelectorAll('a,button,[role=button]')].find((b) => /^play$/i.test((b.textContent || '').trim()) || /\/watch\//.test(b.getAttribute('href') || '') || /play/i.test(b.getAttribute('aria-label') || ''));
              btn?.click?.();
            }).catch(() => {});
          }
        }
        if (!found) return unavailable('no_source');

        // read the quality from the master so the stream is ranked correctly
        let width = null, height = null, bandwidth = null;
        if (found.kind === 'hls') {
          try {
            // Check the playlist with the same origin as the playback proxy.
            const headers = { 'User-Agent': UA, Referer: def.base + '/' };
            if (def.mode) headers.Origin = def.base;
            const r = await fetch(found.url, { headers, signal: AbortSignal.timeout(6000) });
            if (def.mode && !r.ok) return unavailable('http_' + r.status);
            if (r.ok) {
              const text = await r.text();
              if (def.mode && !/^#EXTM3U\b/.test(text.trimStart())) return unavailable('no_source');
              const q = parseMaster(text);
              width = q.width || null; height = q.height || null; bandwidth = q.bandwidth || null;
            }
          } catch (error) {
            if (def.mode) return unavailable(error?.name === 'TimeoutError' ? 'timeout' : 'player_error');
          }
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
