import { withTimeout } from './cache.mjs';

// One browser at a time across the service. Rotate between titles after
// each provider, sharing a job with everyone watching the same episode.
export function sourceUpdates({ providers, read, write, prepare, merge, waitMs = 15000 }) {
  const queue = [];
  const listeners = new Map();
  const scheduled = new Set();
  let running = false;

  function announce(key) {
    for (const done of listeners.get(key) || []) done();
  }

  async function step() {
    const job = queue.shift();
    if (!job) { running = false; return; }
    const { ctx, key, status } = job;
    try {
      if (read(key)?.source_status !== status || !listeners.has(key)) return;
      const provider = providers[status.checked];
      let fresh = [];
      try {
        const response = await withTimeout(provider.resolve(ctx), 70000);
        if (response?.streams?.length) fresh = await prepare(response.streams, ctx);
      } catch { /* A failed check leaves the previous sources intact. */ }
      const latest = read(key);
      if (latest?.source_status !== status) return;
      let streams = latest.streams;
      if (fresh.length) {
        try { streams = merge(latest.streams, fresh, ctx); }
        catch { /* Do not publish malformed provider data. */ }
      }
      const available = streams.some(s => s.provider === provider.id && s.play_url);
      const next = {
        checked: status.checked + 1,
        pending: status.pending.slice(1),
        unavailable: available ? status.unavailable : [...status.unavailable, provider.name],
      };
      write(key, { ...latest, streams, source_status: next });
    } finally {
      scheduled.delete(status);
      announce(key);
      setImmediate(step);
    }
  }

  function start(key, result) {
    if (!providers.length || result.partial) return result;
    const latest = read(key) || result;
    if (latest.source_status) return { ...result, streams: latest.streams, source_status: latest.source_status };
    const status = { checked: 0, pending: providers.map(p => p.name), unavailable: [] };
    write(key, { ...latest, source_status: status });
    return { ...result, source_status: status };
  }

  // Advance an existing entry once per provider, only while a viewer is
  // listening. A disconnected client can resume from the same cursor.
  async function since(ctx, key, after, res) {
    const status = read(key)?.source_status;
    if (status?.pending.length && status.checked === after && !res.destroyed) {
      await new Promise(resolve => {
        const waiting = listeners.get(key) ?? new Set();
        const timer = setTimeout(done, waitMs);
        function done() {
          clearTimeout(timer);
          res.off('close', done);
          waiting.delete(done);
          if (!waiting.size) listeners.delete(key);
          resolve();
        }
        waiting.add(done);
        listeners.set(key, waiting);
        res.once('close', done);
        if (!scheduled.has(status)) {
          scheduled.add(status);
          queue.push({ ctx, key, status });
          if (!running) { running = true; setImmediate(step); }
        }
      });
    }
    const latest = read(key);
    const progress = latest?.source_status;
    if (!progress || after > progress.checked) return { streams: [] };
    const ids = new Set(providers.slice(after, progress.checked).map(p => p.id));
    const streams = latest.streams.filter(s => ids.has(s.provider))
      .map(({ url, origin, captions, ...choice }) => choice);
    return { streams, source_status: progress, original_language: latest.original_language };
  }

  return { start, since };
}
