// Tiny in-memory cache + in-flight coalescing. No deps.
const store = new Map();
const inflight = new Map();
const MAX = 800;

export function get(key) {
  const e = store.get(key);
  if (!e) return undefined;
  if (e.exp < Date.now()) { store.delete(key); return undefined; }
  return e.v;
}

export function set(key, v, ttlMs) {
  if (store.size >= MAX) {
    // drop the oldest entry (Map keeps insertion order)
    const first = store.keys().next().value;
    if (first !== undefined) store.delete(first);
  }
  store.set(key, { v, exp: Date.now() + ttlMs });
}

/** Run fn once per key even if several requests ask at the same time. */
export function once(key, fn) {
  const p = inflight.get(key);
  if (p) return p;
  const np = Promise.resolve().then(fn).finally(() => inflight.delete(key));
  inflight.set(key, np);
  return np;
}

/** Cached read-through. `fn` only runs on a miss. */
export async function cached(key, ttlMs, fn) {
  const hit = get(key);
  if (hit !== undefined) return hit;
  const v = await once(key, fn);
  set(key, v, ttlMs);
  return v;
}

/** Soft deadline: resolves to `fallback` if fn takes longer than ms. */
export function withTimeout(promise, ms, fallback = null) {
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise((r) => setTimeout(() => r(fallback), ms).unref?.()),
  ]);
}

export function stats() {
  return { entries: store.size, inflight: inflight.size };
}
