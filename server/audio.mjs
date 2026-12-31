import { languageCode, languageName, pixels } from './languages.mjs';

// Pick a language, then a picture. A higher-resolution dub must never
// displace the original, even if its dimensions have not been measured.
export function orderStreams(streams) {
  const rank = s => s.original === true ? 0 : s.original === false ? 1 : 2;
  return streams.sort((a,b) => rank(a) - rank(b) || pixels(b) - pixels(a) || (b.bandwidth || 0) - (a.bandwidth || 0));
}

export function describeAudio(stream, original) {
  const code = languageCode(stream.language_code) || languageCode(stream.language);
  const orig = languageCode(original);
  stream.language_code = code || null;
  stream.language = languageName(code) || stream.language || null;
  stream.original = code && orig ? code === orig : null;
  return stream;
}

// Preserve a single stable key when the probe just supplies a missing label.
// Additional tracks share the same URL but select different audio in the player.
export function audioStreams(stream, original) {
  const { audio_tracks: tracks, ...base } = stream;
  if (!tracks?.length) return [describeAudio(base, original)];
  const first = [languageCode(base.language_code), languageCode(original)].find(c => tracks.includes(c)) || tracks[0];
  return tracks.map(code => describeAudio({
    ...base, key: code === first || !base.key ? base.key : base.key + ':audio:' + code, language_code: code,
  }, original));
}

export function hlsAudio(text) {
  const codes = new Set();
  for (const [,tag] of text.matchAll(/^#EXT-X-MEDIA:([^\r\n]+)/gm)) {
    const attrs = Object.fromEntries(Array.from(tag.matchAll(/(?:^|,)\s*([A-Z-]+)=(?:"([^"]*)"|([^,]*))/g),
      ([,key,quoted,plain]) => [key,quoted ?? plain]));
    if (attrs.TYPE !== 'AUDIO') continue;
    const code = languageCode(attrs.LANGUAGE) || languageCode(attrs.NAME);
    if (code) codes.add(code);
  }
  return [...codes];
}

// Read only MPD metadata. Subtitle/label languages and the UI language of the
// manifest are not evidence of a spoken language.
export function dashMetadata(xml) {
  const tags = xml.replace(/<!--[\s\S]*?-->/g,'').match(/<(?:\w+:)?(?:AdaptationSet|Representation)\b[^>]*>|<\/(?:\w+:)?AdaptationSet\s*>/gi) || [];
  const audio = new Set();
  let width = 0, height = 0, type = '', lang = '';
  for (const tag of tags) {
    if (tag.startsWith('</')) { type = lang = ''; continue; }
    const attrs = Object.fromEntries(Array.from(tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g),
      ([,key,double,single]) => [key,double ?? single]));
    const media = attrs.contentType || attrs.mimeType?.split('/')[0];
    const code = languageCode(attrs.lang || attrs['xml:lang']);
    if (/^<(?:\w+:)?AdaptationSet\b/i.test(tag)) {
      type = media || '';
      lang = code;
    }
    if ((media || type) === 'audio' && (code || lang)) audio.add(code || lang);
    if ((media || type) !== 'video') continue;
    const w = Number(attrs.width), h = Number(attrs.height);
    if (w > 0 && h > 0 && w * h > width * height) { width = w; height = h; }
  }
  return { width, height, audio_tracks: [...audio] };
}
