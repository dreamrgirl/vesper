import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { slowProviders } from './providers/slow.mjs';

const movie = { type:'movie', tmdbId:'129' };
const episode = { type:'tv', tmdbId:'1399', season:1, episode:2 };
const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x800\nwide.m3u8\n';

// Exercise the registered adapters without launching Chrome or contacting a provider.
function fixture(t, { verification, response, redirected, stale } = {}) {
  const handlers = {};
  const visits = [], clicks = [], probes = [], styles = [];
  const frame = {};
  let current, route, visible, season = 'Season 8';
  function request(name, source = frame) {
    handlers.request({
      url: () => 'https://media.invalid/' + name, frame: () => source,
      isNavigationRequest: () => false, serviceWorker: () => null,
    });
  }
  const page = {
    route(pattern, handler) { route = handler; },
    on(event, fn) { handlers[event] = fn; },
    mainFrame: () => frame,
    url: () => current,
    goto(url) {
      visits.push(url);
      current = redirected || url;
      visible = false;
      route({ request:()=>({resourceType:()=>'stylesheet'}), abort:()=>styles.push(false), continue:()=>styles.push(true) });
      request('trailer.m3u8', {});
      if (verification) handlers.pageerror(new Error('[Cloudflare Turnstile] private detail'));
      else if (url.includes('/watch/')) request('watch.m3u8');
      else request('preview.m3u8');
      return { ok: () => true };
    },
    waitForTimeout() {},
    getByRole(role, options) {
      if (role === 'menuitem') {
        return { click() {
          if (!options.name.test('Season 1 10 episodes') || options.name.test('Season 10 6 episodes')) throw Error('wrong season');
          season = 'Season 1';
        } };
      }
      if (typeof options.name === 'string') {
        return { first() { return this; }, waitFor() { if (stale) throw Error('stale episodes'); } };
      }
      if (options.name.test('Season 8')) {
        return { first() { return this; }, isVisible:()=>true, innerText:()=>season, click() {} };
      }
      if (options.name.test('E1 – Winterfell')) {
        return { first() { return this; }, getAttribute:()=>'E1 – Winterfell' };
      }
      return {
        first() { return this; },
        isVisible() { const wasVisible = visible; visible = true; return wasVisible; },
        isEnabled: () => true,
        evaluate(fn) {
          fn({ click() {
            clicks.push(options.name.test('Play') ? [role, options.name.test('Play trailer')] :
              [season, options.name.test('E2 – The Kingsroad'), options.name.test('E20 – Different episode')]);
            request('promo.m3u8', {});
            request('file?redirect=promo.m3u8');
            request('title.m3u8?token=x');
          } });
        },
      };
    },
  };
  t.mock.method(chromium, 'launch', async () => ({newPage:async()=>page, close:async()=>{}}));
  t.mock.method(globalThis, 'fetch', async (url, {headers}) => {
    probes.push([url, headers.Origin, headers.Referer]);
    return response ? response() : new Response(master);
  });
  return { visits, clicks, probes, styles };
}

const provider = id => slowProviders.find(p => p.id === id);

test('Cinejoy opens the specific watch URL with CSS and validates the playlist using playback headers', async t => {
  const f = fixture(t);
  for (const ctx of [movie, episode]) {
    const result = await provider('cinejoy').resolve(ctx);
    assert.deepEqual(result.streams.map(s => [s.width, s.height]), [[1920,800]]);
  }
  assert.deepEqual(f.visits, ['https://cinejoy.pk/watch/movie/129', 'https://cinejoy.pk/watch/tv/1399/1/2']);
  assert.deepEqual(f.clicks, []);
  assert.deepEqual(f.styles, [true,true]);
  assert.deepEqual(f.probes, Array(2).fill(['https://media.invalid/watch.m3u8','https://cinejoy.pk','https://cinejoy.pk/']));
});

test('title pages wait for Play once and ignore previews, unrelated frames and misleading query strings', async t => {
  const f = fixture(t);
  for (const id of ['movy','kaizoku']) {
    const result = await provider(id).resolve(episode);
    assert.equal(result.streams[0]?.url, 'https://media.invalid/title.m3u8?token=x');
  }
  assert.deepEqual(f.visits, ['https://www.movy.sc/tv/1399/1/2','https://kaizoku.site/show/1399']);
  assert.deepEqual(f.clicks, [['button',false],['Season 1',true,false]]);
  assert.deepEqual(f.styles, [true,true]);
});

test('Kaizoku never starts the default season while the requested one is still loading', async t => {
  const f = fixture(t, {stale:true});
  assert.deepEqual((await provider('kaizoku').resolve(episode)).streams, []);
  assert.deepEqual([f.clicks, f.probes], [[],[]]);
});

test('a verification error stops before interaction and does not expose page details', async t => {
  const f = fixture(t, {verification:true});
  assert.deepEqual(await provider('kaizoku').resolve(movie), {streams:[],issue:'verification_error'});
  assert.deepEqual([f.clicks, f.probes], [[],[]]);
});

test('a redirect to a different title never starts a player', async t => {
  const f = fixture(t, {redirected:'https://www.movy.sc/movie/987'});
  assert.deepEqual(await provider('movy').resolve(movie), {streams:[],issue:'navigation_failed'});
  assert.deepEqual([f.clicks, f.probes], [[],[]]);
});

test('a denied or non-playlist response is never published as an HLS source', async t => {
  const responses = [new Response(null,{status:403}),new Response('<html>unavailable</html>')];
  fixture(t, {response:()=>responses.shift()});
  for (const issue of ['http_403','no_source']) {
    assert.deepEqual(await provider('cinejoy').resolve(movie), {streams:[],issue});
  }
});
