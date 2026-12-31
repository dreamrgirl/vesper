import { hlsAudio } from './audio.mjs';

// HLS master playlist → best resolution / bitrate, so streams can be ranked by quality
// without downloading any media.
//
// A 1920x800 cinema crop keeps its original pixels and aspect ratio.
export function parseMaster(text) {
  let height = 0, width = 0, bandwidth = 0, variants = 0;
  for (const m of text.matchAll(/#EXT-X-STREAM-INF:([^\n]+)/g)) {
    variants++;
    const res = /RESOLUTION=(\d+)x(\d+)/.exec(m[1]);
    const bw = /(?:^|,)\s*BANDWIDTH=(\d+)/.exec(m[1]);
    if (res) {
      const w = Number(res[1]), h = Number(res[2]);
      if (w * h > width * height) { width = w; height = h; bandwidth = 0; }
      if (w * h < width * height) continue;
    } else if (height) {
      continue;
    }
    if (bw) bandwidth = Math.max(bandwidth, Number(bw[1]));
  }
  return { height, width, bandwidth, variants };
}

export function inferHeight(url) {
  const m = /\/(\d{3,4})p?\//.exec(String(url));
  if (!m) return 0;
  const h = Number(m[1]);
  return h >= 240 && h <= 4320 ? h : 0;
}

/** A ranking hint. The player checks the decoded frame before showing it. */
export function isHd(s) {
  return s.height >= 1080 || (s.width >= 1920 && s.height >= 720);
}

// Native HLS has no JS resolution selector. Offer only eligible video variants,
// keeping the original audio, subtitle, encryption and media-playlist tags.
// Unlabelled variants need a decoder check when there is no known HD option.
export function nativeHdMaster(text) {
  const lines = text.split(/\r?\n/);
  const variants = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF:')) continue;
    const size = /\bRESOLUTION=(\d+)x(\d+)/i.exec(lines[i]);
    let uri = i + 1;
    while (uri < lines.length && (!lines[uri].trim() || lines[uri].trim().startsWith('#'))) uri++;
    if (uri === lines.length) return null;
    variants.push({ tag:i, uri, hd:size ? isHd({width:+size[1],height:+size[2]}) : null });
  }
  if (!variants.length) return text;
  const hasHD = variants.some(v => v.hd);
  const remove = new Set();
  for (const v of variants) {
    if (v.hd || (v.hd === null && !hasHD)) continue;
    remove.add(v.tag);
    remove.add(v.uri);
  }
  if (variants.every(v => remove.has(v.tag))) return null;
  return lines.filter((_,i) => !remove.has(i)).join('\n');
}

export async function hlsQuality(url, headers, timeoutMs = 1500) {
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    const text = await r.text();
    if (!text.startsWith('#EXTM3U')) return null;
    const q = parseMaster(text);
    if (!q.height) q.height = inferHeight(url);
    if (!q.width && q.height) q.width = Math.round((q.height * 16) / 9);
    q.audio_tracks = hlsAudio(text);
    return q.height || q.bandwidth || q.audio_tracks.length ? q : null;
  } catch {
    return null;
  }
}
