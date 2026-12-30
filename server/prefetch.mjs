// Identical, finite segments share one upstream request. Every viewer has an
// independent cursor, so the slowest viewer cannot block the rest of a room.
const MiB = 1024 * 1024;
const render = ['true','1'].includes(process.env.RENDER);
const keyOf = (url, headers) => JSON.stringify([url, Object.entries(headers).sort()]);

function streamFor(job) {
  let cursor = 0;
  return new Response(new ReadableStream({
    async pull(controller) {
      while (cursor === job.chunks.length && !job.done) await job.next.promise;
      if (cursor < job.chunks.length) controller.enqueue(job.chunks[cursor++]);
      else if (job.error) controller.error(job.error);
      else controller.close();
    },
  }), { headers: job.headersOut });
}

export function createPool({
  capacity = (render ? 48 : 96) * MiB, maxItem = 8 * MiB,
  parallel = render ? 6 : 8, perHost = 4, ttl = 90_000,
  fetcher = fetch,
} = {}) {
  const cache = new Map(), jobs = new Map(), hosts = new Map(), queue = [];
  let bytes = 0, running = 0, speculative = 0, hits = 0, joined = 0;

  function drop(key) {
    bytes -= cache.get(key).length;
    cache.delete(key);
  }

  function remember(job) {
    job.expires = Date.now() + job.ttl;
    bytes += job.length;
    cache.set(job.key, job);
    while (bytes > capacity || cache.size > 512) drop(cache.keys().next().value);
  }

  async function download(job) {
    const abort = new AbortController();
    const deadline = setTimeout(() => abort.abort(), 12_000);
    try {
      const response = await fetcher(job.url, { headers: job.headers, signal: abort.signal });
      const length = Number(response.headers.get('content-length'));
      const policy = response.headers.get('cache-control') || '';
      const age = Number(response.headers.get('age')) || 0;
      const seconds = policy.match(/\bs-maxage\s*=\s*"?(\d+)/i) ?? policy.match(/\bmax-age\s*=\s*"?(\d+)/i);
      job.ttl = seconds ? Math.min(ttl, (Number(seconds[1]) - age) * 1000) : ttl;
      // Pass large files, partial transfers and unbounded responses through.
      // They must never compete with the bounded segment cache for memory.
      if (response.status !== 200 || !response.body || !(length > 0 && length <= maxItem) ||
          response.headers.has('content-encoding') || response.headers.has('set-cookie') ||
          response.headers.get('vary') === '*' || job.ttl <= 0 || /no-store|no-cache|private/i.test(policy)) {
        if (job.wanted) job.direct = response;
        else await response.body?.cancel();
        return;
      }
      job.headersOut = { 'content-length': String(length), 'content-type': response.headers.get('content-type') || 'application/octet-stream' };
      job.ready.resolve();
      for await (const chunk of response.body) {
        job.length += chunk.byteLength;
        if (job.length > length) throw Error('Oversized media segment');
        job.chunks.push(chunk);
        job.next.resolve();
        job.next = Promise.withResolvers();
      }
      if (job.length !== length) throw Error('Truncated media segment');
      remember(job);
    } catch (error) {
      job.error = error;
    } finally {
      clearTimeout(deadline);
      job.done = true;
      job.ready.resolve();
      job.next.resolve();
      jobs.delete(job.key);
    }
  }

  function drain() {
    while (running < parallel && queue.length) {
      const index = queue.findIndex(j => {
        const count = hosts.get(j.host) || 0;
        return j.wanted ? count < perHost :
          speculative < 2 && running < parallel - 2 && count < perHost - 1;
      });
      if (index < 0) return;
      const [job] = queue.splice(index, 1);
      const warm = !job.wanted;
      if (warm) speculative++;
      running++;
      hosts.set(job.host, (hosts.get(job.host) || 0) + 1);
      download(job).finally(() => {
        running--;
        if (warm) speculative--;
        const count = hosts.get(job.host) - 1;
        if (count) hosts.set(job.host, count);
        else hosts.delete(job.host);
        drain();
      });
    }
  }

  function request(url, headers, wanted) {
    const key = keyOf(url, headers);
    const saved = cache.get(key);
    if (saved && saved.expires > Date.now()) {
      if (wanted) {
        hits++;
        cache.delete(key);
        cache.set(key, saved);
      }
      return saved;
    }
    if (saved) drop(key);
    const pending = jobs.get(key);
    if (pending) {
      if (wanted) {
        joined++;
        pending.wanted = true;
        const i = queue.indexOf(pending);
        if (i >= 0) { queue.splice(i, 1); queue.unshift(pending); drain(); }
      }
      return pending;
    }
    if (queue.length >= (wanted ? 48 : 12)) return;
    const job = {
      key, url, headers, wanted, host: new URL(url).host, length: 0, chunks: [],
      ready: Promise.withResolvers(), next: Promise.withResolvers(),
    };
    jobs.set(key, job);
    if (wanted) queue.unshift(job);
    else queue.push(job);
    drain();
    return job;
  }

  async function get(url, headers, upcoming = []) {
    const job = request(url, headers, true);
    if (!job) return null;
    await job.ready.promise;
    if (job.direct) {
      const response = job.direct;
      job.direct = undefined;
      return response;
    }
    if (!job.headersOut) return null;
    for (const next of upcoming.slice(0, 2)) {
      if (next) request(next, headers, false);
    }
    return streamFor(job);
  }

  function stats() {
    return { entries: cache.size, mb: Math.round(bytes / MiB), queued: queue.length, active: running, hits, joined };
  }
  return { get, stats };
}

export const { get, stats } = createPool();
