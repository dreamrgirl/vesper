// HLS master playlist → best resolution / bitrate, so streams can be ranked by quality
// without downloading any media.
//
// Films are usually letterboxed (1920x800 for a 2.39:1 movie inside a 1080p frame), so
// "1080p" is decided by the *width* (or a full 1080 height), never by height alone.
export function parseMaster(text) {
  let height = 0, width = 0, bandwidth = 0, variants = 0;
  for (const m of text.matchAll(/#EXT-X-STREAM-INF:([^\n]+)/g)) {
    variants++;
    const res = /RESOLUTION=(\d+)x(\d+)/.exec(m[1]);
    const bw = /BANDWIDTH=(\d+)/.exec(m[1]);
    if (res) {
      const w = Number(res[1]), h = Number(res[2]);
      if (w * h > width * height) { width = w; height = h; }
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

/** True for 1080p-class sources, including letterboxed 1920x800 masters. */
export function isHd(s) {
  return (s.width || 0) >= 1920 || (s.height || 0) >= 1080;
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
    return q.height || q.bandwidth ? q : null;
  } catch {
    return null;
  }
}
