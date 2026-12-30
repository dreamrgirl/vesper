import { withTimeout } from './cache.mjs';

// The first viewer and all subsequent viewers share the same source lookup.
// A follow-up can wait for the remaining sources without launching another job.
export function resolutionQueue({ start, snapshot, finish, cached }) {
  const jobs = new Map();
  return async function resolve(ctx, key, { budgetMs, force = false, complete = false } = {}) {
    let job = jobs.get(key);
    const shared = !!job;
    if (!job) {
      const hit = !force && cached(key);
      if (hit) return { ...hit, cached: true, partial: false };
      const started = Date.now();
      let release, grace;
      const first = new Promise(resolve => { release = resolve; });
      const { state, done } = start(ctx, streams => {
        if (!streams.length) return;
        // Give an original-language source a short head start over a dub.
        if (streams.some(s => s.original !== false)) release();
        else if (!grace) grace = setTimeout(release, 350);
      });
      const current = () => snapshot(state, ctx, started);
      const final = done.then(() => finish(ctx, key, current()))
        .finally(() => { clearTimeout(grace); jobs.delete(key); });
      // A viewer may leave before the optional metadata and HD probes finish.
      final.catch(() => {});
      job = { current, first: Promise.race([first, final]), final };
      jobs.set(key, job);
    }
    const result = await withTimeout(complete ? job.final : job.first, budgetMs);
    if (result) return { ...result, cached: shared, partial: false };
    return { ...job.current(), cached: shared, partial: true, wait_for_providers: true };
  };
}
