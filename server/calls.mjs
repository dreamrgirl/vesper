import { createHmac, randomBytes } from 'node:crypto';
import { cloudflareTurn, turnixTurn } from './managed-turn.mjs';

// Each call enrolment has a fresh address. It is unrelated to the private
// room resume token. Old offers cannot reach a rejoined or replaced seat.
const endpoint = () => randomBytes(12).toString('base64url');
const list = (value, protocol) => value.split(',').map(s => s.trim())
  .filter(s => protocol.test(s) && !/[\s@]/.test(s)).slice(0, 5);

export function callService(send, roster, {
  stun = process.env.PARTY_STUN_URLS ?? 'stun:stun.l.google.com:19302',
  turn = process.env.PARTY_TURN_URLS ?? '',
  secret = process.env.PARTY_TURN_SECRET,
  turnix, cloudflare,
} = {}) {
  const stunUrls = list(stun, /^stuns?:./);
  const turnUrls = list(turn, /^turns?:./);
  // Select one provider at startup. Never switch to paid Cloudflare traffic
  // when a Turnix account runs out of its free allowance.
  const relay = turnixTurn(turnix) ?? cloudflareTurn(cloudflare);

  function iceServers(id) {
    const servers = [];
    if (stunUrls.length) servers.push({ urls: stunUrls });
    if (secret && turnUrls.length) {
      // coturn REST credentials, scoped to this call and valid for at most
      // the standard room lifetime. The shared secret stays on the server.
      const username = Math.floor(Date.now() / 1000 + 12 * 3600) + ':' + id;
      const credential = createHmac('sha1', secret).update(username).digest('base64');
      servers.push({ urls: turnUrls, username, credential });
    }
    return servers;
  }

  function reset(member) {
    if (member.turnUser) void relay.revoke?.(member.turnUser);
    member.turnUser = member.joining = member.call = undefined;
    member.camera = false;
  }

  async function join(room, member, active, budget) {
    if (active === false) {
      const announced = !!member.call;
      reset(member);
      if (announced) roster(room);
      return;
    }
    if (active !== true || member.call || member.joining) return;
    const id = member.joining = endpoint();
    const ice = iceServers(id);
    if (relay && ++budget.turn <= 20) {
      const server = await relay.issue();
      // A leave, reconnect or room closure can race the HTTP response.
      if (member.joining !== id) {
        if (server) void relay.revoke?.(server.username);
        return;
      }
      if (server) {
        member.turnUser = server.username;
        ice.push(server);
      }
    }
    member.joining = undefined;
    member.call = id;
    send(member.ws, { op: 'call-ready', call: id, ice });
    roster(room);
  }

  function signal(room, member, msg) {
    if (!member.call || member.call !== msg.from) return;
    if (msg.op === 'camera') {
      if (typeof msg.on !== 'boolean' || member.camera === msg.on) return;
      member.camera = msg.on;
      roster(room);
      return;
    }
    if (typeof msg.to !== 'string' || msg.to === member.call) return;
    const peer = Array.from(room.members.values()).find(m => m.call === msg.to);
    if (!peer?.ws) return;
    const relay = { op: 'signal', from: member.call, to: peer.call };
    const { description, candidate } = msg;
    if (description) {
      // One designated offerer per pair, including ICE restarts.
      const type = member.id < peer.id ? 'offer' : 'answer';
      const sdp = description.sdp;
      if (description.type !== type || typeof sdp !== 'string' || sdp.length > 24000 ||
          !sdp.startsWith('v=0') || !sdp.includes('\nm=audio ') || !sdp.includes('\nm=video ') ||
          sdp.includes('\nm=application ')) return;
      relay.description = { type, sdp };
    } else if (candidate) {
      const { candidate: line, sdpMid, sdpMLineIndex, usernameFragment } = candidate;
      if (typeof line !== 'string' || !line.startsWith('candidate:') || line.length > 1500 ||
          /[\r\n]/.test(line) || (sdpMid != null && (typeof sdpMid !== 'string' || sdpMid.length > 32)) ||
          (sdpMLineIndex !== 0 && sdpMLineIndex !== 1) ||
          (usernameFragment != null && (typeof usernameFragment !== 'string' || usernameFragment.length > 256))) return;
      relay.candidate = { candidate: line, sdpMid, sdpMLineIndex, usernameFragment };
    } else if (msg.restart === true && member.id > peer.id) {
      relay.restart = true;
    } else return;
    // A slow call receiver must never fill its playback command queue.
    if (peer.ws.bufferedAmount < 32 * 1024) send(peer.ws, relay);
  }
  return { join, signal, reset };
}
