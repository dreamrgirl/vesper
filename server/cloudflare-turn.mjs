// Only the signalling server holds the TURN key. Each caller gets a separate
// temporary credential, even if several people join from the same network.
export function cloudflareTurn({
  keyId = process.env.TURN_KEY_ID?.trim(),
  token = process.env.TURN_KEY_API_TOKEN?.trim(),
  request = fetch, timeoutMs = 2500,
} = {}) {
  if (!keyId && !token) return;
  if (!keyId || !token) {
    console.warn('Cloudflare TURN disabled. Set both TURN_KEY_ID and TURN_KEY_API_TOKEN.');
    return;
  }
  const base = 'https://rtc.live.cloudflare.com/v1/turn/keys/' + encodeURIComponent(keyId) + '/credentials/';
  // Ignore any provider-specific metadata, STUN entries and unsupported ports.
  const allowed = /^(?:turn:turn\.cloudflare\.com:(?:3478\?transport=(?:udp|tcp)|443\?transport=udp|80\?transport=tcp)|turns:turn\.cloudflare\.com:(?:443|5349)\?transport=tcp)$/;
  const post = (path, body) => request(base + path, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let retryAfter = 0;
  async function issue() {
    if (Date.now() < retryAfter) return;
    let status;
    try {
      // Match the longest watch party. Leaving revokes the credential earlier.
      const response = await post('generate-ice-servers', { ttl: 12 * 3600 });
      status = response.status;
      if (response.ok) {
        const { iceServers } = await response.json();
        for (const { urls, username, credential } of iceServers) {
          if (typeof username !== 'string' || !username || typeof credential !== 'string' || !credential) continue;
          const relay = [urls].flat().filter(url => typeof url === 'string' && allowed.test(url));
          if (relay.length) return { urls: relay, username, credential };
        }
      } else await response.body?.cancel();
    } catch { /* Never log response bodies, credentials, request URLs or network errors. */ }
    if (Date.now() >= retryAfter) {
      retryAfter = Date.now() + 15_000;
      console.warn('Cloudflare TURN unavailable (' + (status || 'network error') + '). Using fallback ICE servers.');
    }
  }
  async function revoke(username) {
    try {
      const response = await post(encodeURIComponent(username) + '/revoke');
      await response.body?.cancel();
    } catch { /* Best effort. The credential also has a fixed expiry. */ }
  }
  return { issue, revoke };
}
