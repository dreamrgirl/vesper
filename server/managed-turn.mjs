// Only the signalling server holds the project token. Request a separate
// credential per caller without sending names, room codes or viewer IPs.
export function turnixTurn({
  token = process.env.TURNIX_API_TOKEN?.trim(), request = fetch, timeoutMs = 2500,
} = {}) {
  if (!token) return;
  // Keep UDP/TCP on 3478 and TLS over TCP on 443 for browser compatibility.
  const allowed = /^(?:turn:[a-z0-9-]+\.turnix\.io:3478\?transport=(?:udp|tcp)|turns:[a-z0-9-]+\.turnix\.io:443\?transport=tcp)$/;
  return provider('Turnix', 'https://turnix.io/api/v1/credentials/ice', allowed, token, request, timeoutMs);
}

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
  const relay = provider('Cloudflare', base + 'generate-ice-servers', allowed, token, request, timeoutMs);
  relay.revoke = async username => {
    try {
      const response = await request(base + encodeURIComponent(username) + '/revoke', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
        headers: { Authorization: 'Bearer ' + token },
      });
      await response.body?.cancel();
    } catch { /* Best effort. The credential also has a fixed expiry. */ }
  };
  return relay;
}

function provider(name, url, allowed, token, request, timeoutMs) {
  const post = () => request(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ttl: 12 * 3600 }), // Maximum party lifetime.
  });
  let retryAfter = 0;
  async function issue() {
    if (Date.now() < retryAfter) return;
    let status;
    try {
      const response = await post();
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
      const quota = name === 'Turnix' && status === 429;
      retryAfter = Date.now() + (quota ? 300_000 : 15_000);
      const reason = quota ? 'usage limit reached' : status || 'network error';
      console.warn(name + ' TURN unavailable (' + reason + '). Using fallback ICE servers.');
    }
  }
  return { issue };
}
