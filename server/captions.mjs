// Subtitle aggregation: every provider hands over captions in its own shape;
// here they are merged, de-duplicated and labelled with an ISO 639-1 code.
import { withTimeout } from './cache.mjs';

import { CODES } from './languages.mjs';

export function codeOf(language) {
  if (!language) return 'und';
  const key = String(language).trim().toLowerCase();
  if (key.length === 2) return key;
  if (Object.hasOwn(CODES, key)) return CODES[key];
  // "English - SDH", "Portuguese (BR)" … strip decorations
  const bare = key.replace(/\s*[\(\[].*?[\)\]]/g, '').replace(/\s*[-–|].*$/, '').trim();
  if (Object.hasOwn(CODES, bare)) return CODES[bare];
  return bare.replace(/[^a-z]/g, '').slice(0, 8) || 'und';
}

const nameOf = new Map(); // code -> prettiest display name seen
function betterName(a, b) {
  // prefer latin-script names so the language picker is readable
  const score = (s) => (/^[\x20-\x7e]+$/.test(s) ? 2 : 1) + (s.length < 24 ? 1 : 0);
  return score(a) >= score(b) ? a : b;
}

/** Merge caption lists from several providers into one clean, de-duplicated list. */
export function mergeCaptions(lists, { original } = {}) {
  // keep one entry per (language, provider) so the user can pick whose subtitles to use
  const byKey = new Map();
  for (const { source, items } of lists) {
    for (const c of items || []) {
      if (!c || (!c.url && !c.proxied)) continue;
      const code = c.code || codeOf(c.language);
      const label = (c.language || code || 'Unknown').trim();
      const key = code + '|' + source;
      const cur = byKey.get(key);
      const entry = {
        language: label,
        code,
        url: c.proxied,
        raw: c.url,
        type: c.type || 'vtt',
        source,
        default: false,
      };
      if (!cur) byKey.set(key, entry);
      else if (cur.type !== 'vtt' && entry.type === 'vtt') Object.assign(cur, { url: entry.url, raw: entry.raw, type: 'vtt' });
    }
  }
  const out = [...byKey.values()];
  const origCode = codeOf(original);
  const pick = out.find((c) => c.code === 'en') || out.find((c) => c.code === origCode) || out[0];
  if (pick) pick.default = true;
  const srcRank = { vidlink: 0, vidrock: 1 };
  out.sort((a, b) => Number(b.default) - Number(a.default) || a.language.localeCompare(b.language) || (srcRank[a.source] ?? 9) - (srcRank[b.source] ?? 9));
  return out;
}

/** Ask every provider for captions, never wait long, never throw. */
export async function collectCaptions(providers, ctx, proxyFor) {
  const settled = await Promise.all(providers.map(async (p) => {
    if (typeof p.captions !== 'function') return { source: p.id, items: [] };
    const items = await withTimeout(p.captions(ctx), 2200, []);
    return { source: p.id, items: Array.isArray(items) ? items.map((c) => ({ ...c, proxied: proxyFor(c.url, c.origin) })) : [] };
  }));
  return mergeCaptions(settled, { original: ctx.originalName || null });
}
