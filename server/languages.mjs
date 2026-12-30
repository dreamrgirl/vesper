// Shared between the resolver and both players. No provider or network dependencies.
export const CODES = {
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
  assamese: 'as', bhojpuri: 'bho', 'தமிழ்': 'ta', 'తెలుగు': 'te', 'ಕನ್ನಡ': 'kn',
  'മലയാളം': 'ml', 'हिंदी': 'hi', 'मराठी': 'mr', 'ਪੰਜਾਬੀ': 'pa', 'ગુજરાતી': 'gu',
  'español latino': 'es', 'latin american spanish': 'es', 'castilian': 'es', 'mandarin': 'zh',
  cantonese: 'yue', cn: 'yue', '廣東話': 'yue', '粵語': 'yue',
};

const names = new Intl.DisplayNames('en', { type: 'language', fallback: 'none' });

// Provider labels, TMDB codes, HLS BCP 47 tags and DASH ISO 639-2 tags
// describe the same tracks. Do not turn an arbitrary string into a language.
export function languageCode(input) {
  if (typeof input !== 'string') return '';
  const tag = input.trim().toLowerCase().replaceAll('_', '-');
  const bare = tag.replace(/\s*[(\[].*$/, '').replace(/\s+[-–|·].*$/, '').trim();
  if (Object.hasOwn(CODES, tag)) return CODES[tag];
  if (Object.hasOwn(CODES, bare)) return CODES[bare];
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/.test(bare) || /^(und|mul|zxx|mis|ost)(-|$)/.test(bare)) return '';
  try {
    const code = new Intl.Locale(bare).language;
    return code && names.of(code) ? code : '';
  } catch { return ''; }
}

export function languageName(input) {
  const code = languageCode(input);
  return code ? names.of(code) : '';
}

// A missing width is common for progressive files. Compare their nominal
// resolution with measured frame sizes, preserving actual cinema crops.
export function pixels(size) {
  const height = size.height || 0;
  return (size.width || Math.round(height * 16 / 9)) * height;
}
