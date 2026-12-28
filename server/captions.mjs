// Subtitle aggregation: every provider hands over captions in its own shape;
// here they are merged, de-duplicated and labelled with an ISO 639-1 code.
import { withTimeout } from './cache.mjs';

// English name / native name -> ISO 639-1. Keep the list small and high-signal;
// unknown names still pass through with a slugged code.
const CODES = {
  english: 'en', hindi: 'hi', 'हिन्दी': 'hi', arabic: 'ar', 'اَلْعَرَبِيَّةُ': 'ar', 'العربية': 'ar',
  bengali: 'bn', 'বাংলা': 'bn', chinese: 'zh', '中文': 'zh', '简体中文': 'zh', '繁體中文': 'zh',
  czech: 'cs', danish: 'da', dutch: 'nl', finnish: 'fi', french: 'fr', 'français': 'fr',
  german: 'de', 'deutsch': 'de', greek: 'el', hebrew: 'he', hungarian: 'hu', indonesian: 'id',
  italian: 'it', 'italiano': 'it', japanese: 'ja', '日本語': 'ja', korean: 'ko', '한국어': 'ko',
  malay: 'ms', norwegian: 'no', persian: 'fa', polish: 'pl', 'polski': 'pl', portuguese: 'pt',
  'português': 'pt', romanian: 'ro', russian: 'ru', 'русский': 'ru', spanish: 'es', 'español': 'es',
  swedish: 'sv', tamil: 'ta', telugu: 'te', thai: 'th', turkish: 'tr', 'türkçe': 'tr',
  ukrainian: 'uk', vietnamese: 'vi', filipino: 'tl', serbian: 'sr', croatian: 'hr', bulgarian: 'bg',
  slovak: 'sk', slovenian: 'sl', catalan: 'ca', icelandic: 'is', urdu: 'ur', malayalam: 'ml',
  kannada: 'kn', marathi: 'mr', gujarati: 'gu', punjabi: 'pa', swahili: 'sw', afrikaans: 'af',
  estonian: 'et', latvian: 'lv', lithuanian: 'lt', bosnian: 'bs', albanian: 'sq', macedonian: 'mk',
  georgian: 'ka', armenian: 'hy', kazakh: 'kk', kurdish: 'ku', somali: 'so', amharic: 'am',
  nepali: 'ne', sinhala: 'si', burmese: 'my', khmer: 'km', lao: 'lo', mongolian: 'mn', uzbek: 'uz',
  pashto: 'ps', tajik: 'tg', azerbaijani: 'az', belarusian: 'be', irish: 'ga', welsh: 'cy',
  basque: 'eu', galician: 'gl', latin: 'la', 'english (us)': 'en', 'english (uk)': 'en',
  'brazilian portuguese': 'pt', 'portuguese (br)': 'pt', 'castilian spanish': 'es',
  'spanish (es)': 'es', 'chinese (simplified)': 'zh', 'chinese (traditional)': 'zh',
  'malayalam': 'ml', 'assamese': 'as', 'bhojpuri': 'bho',
};

export function codeOf(language) {
  if (!language) return 'und';
  const key = String(language).trim().toLowerCase();
  if (key.length === 2) return key;
  if (CODES[key]) return CODES[key];
  // "English - SDH", "Portuguese (BR)" … strip decorations
  const bare = key.replace(/\s*[\(\[].*?[\)\]]/g, '').replace(/\s*[-–|].*$/, '').trim();
  if (CODES[bare]) return CODES[bare];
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
