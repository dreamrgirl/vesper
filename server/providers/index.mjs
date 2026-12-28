// Provider registry. Adding a source = one file exporting { id, name, resolve, captions? }.
import * as vidlink from './vidlink.mjs';
import * as vidrock from './vidrock.mjs';

export const providers = [vidrock, vidlink];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Resolve every provider in parallel. A provider that hangs or throws only costs
 * `timeoutMs` and never fails the whole request.
 */
export async function resolveAll(ctx, { timeoutMs = 6000 } = {}) {
  const settled = await Promise.all(providers.map(async (p) => {
    const t0 = Date.now();
    const timeout = sleep(timeoutMs).then(() => { throw new Error('timeout'); });
    try {
      const r = await Promise.race([p.resolve(ctx), timeout]);
      return { id: p.id, streams: r?.streams || [], captions: r?.captions || [], ms: Date.now() - t0 };
    } catch (e) {
      return { id: p.id, streams: [], captions: [], error: String(e?.message || e), ms: Date.now() - t0 };
    }
  }));
  return {
    streams: settled.flatMap((r) => r.streams),
    captionLists: settled.map((r) => ({ source: r.id, items: r.captions || [] })),
    errors: settled.filter((r) => r.error).map((r) => ({ provider: r.id, error: r.error })),
    timings: Object.fromEntries(settled.map((r) => [r.id, r.ms])),
  };
}
