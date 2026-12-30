import { dashMetadata } from './audio.mjs';

// DASH sessions: provider manifests carry a cookie + relative segment names, so we
// mount the remote tree under /dash/<token>/... and let dash.js resolve relatively.
const sessions = new Map();

export function createSession(playlist, headers = {}) {
  const token = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const base = playlist.replace(/[^/]*$/, '');
  sessions.set(token, { base, headers });
  setTimeout(() => sessions.delete(token), 3 * 60 * 60 * 1000).unref?.();
  return { token, url: `/dash/${token}/${playlist.split('/').pop()}` };
}

export function getSession(token) {
  return sessions.get(token);
}

// Use the same session as playback. A failed probe is never a playback error.
export async function dashQuality(path, userAgent, timeoutMs) {
  const match = /^\/dash\/([a-z0-9]+)\/(.+)$/.exec(path);
  const session = match && getSession(match[1]);
  if (!session) return null;
  try {
    const response = await fetch(session.base + match[2], {
      headers: { 'User-Agent': userAgent, ...session.headers }, signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok || Number(response.headers.get('content-length')) > 2_000_000) {
      await response.body?.cancel();
      return null;
    }
    const xml = await response.text();
    return xml.includes('<MPD') ? dashMetadata(xml) : null;
  } catch { return null; }
}
