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
