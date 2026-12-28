// Segment prefetch buffer.
//
// hls.js / dash.js ask for one segment at a time. A provider CDN is usually limited
// per connection, so the player sits idle between requests. Here the server starts
// downloading the next few segments as soon as one is requested and serves them from
// memory when the player asks — turning a serial download into a pipelined one
// without touching the player.
//
// Some CDNs (vidcore) stall when several connections hit them at once, so concurrency
// is capped per host.
const MAX_BYTES = 220 * 1024 * 1024;   // memory ceiling for buffered segments
const PARALLEL = 10;                   // global cap
const PER_HOST = 4;                    // cap per CDN host
const DOWNLOAD_TIMEOUT = 20000;

const cache = new Map();               // url -> { buf, ts }
const inflight = new Map();            // url -> Promise<Buffer|null>
let bytes = 0;
let active = 0;
const activeHost = new Map();
const queue = [];

const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };

function evict() {
  while (bytes > MAX_BYTES && cache.size) {
    const oldest = cache.keys().next().value;
    const e = cache.get(oldest);
    bytes -= e.buf.length;
    cache.delete(oldest);
  }
}

function touch(url) {
  const e = cache.get(url);
  if (!e) return null;
  cache.delete(url);            // re-insert to mark as most-recently-used
  cache.set(url, e);
  return e.buf;
}

function schedule() {
  while (active < PARALLEL && queue.length) {
    const idx = queue.findIndex((job) => (activeHost.get(job.host) || 0) < PER_HOST);
    if (idx < 0) return;
    const [job] = queue.splice(idx, 1);
    active++;
    activeHost.set(job.host, (activeHost.get(job.host) || 0) + 1);
    job.run().finally(() => {
      active--;
      activeHost.set(job.host, (activeHost.get(job.host) || 1) - 1);
      schedule();
    });
  }
}

async function download(url, headers, attempt = 0) {
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT) });
    if (!r.ok) throw new Error('http ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length) throw new Error('empty');
    if (cache.has(url)) bytes -= cache.get(url).buf.length;
    cache.set(url, { buf, ts: Date.now() });
    bytes += buf.length;
    evict();
    return buf;
  } catch {
    if (attempt === 0) return download(url, headers, 1);   // one retry, usually the connection was cold
    return null;
  }
}

/** Blocking get: returns the segment bytes, waiting for an in-flight download if needed. */
export async function get(url, headers) {
  const hit = touch(url);
  if (hit) return hit;
  if (inflight.has(url)) return inflight.get(url);
  const p = download(url, headers).finally(() => inflight.delete(url));
  inflight.set(url, p);
  return p;
}

/** Fire-and-forget warm-up of the next segments (per-host capped). */
export function warm(urls, headers) {
  for (const url of urls) {
    if (!url || cache.has(url) || inflight.has(url)) continue;
    if (queue.some((j) => j.url === url)) continue;
    queue.push({
      url,
      host: hostOf(url),
      run: () => {
        if (cache.has(url)) return Promise.resolve();
        const p = download(url, headers).finally(() => inflight.delete(url));
        inflight.set(url, p);
        return p;
      },
    });
  }
  schedule();
}

export function stats() {
  return { entries: cache.size, mb: Math.round(bytes / 1048576), queued: queue.length, active };
}
