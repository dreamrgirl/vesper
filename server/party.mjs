import { randomBytes, randomInt } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { callService } from './calls.mjs';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const makeCode = () => Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join('');
const statuses = new Set(['ready', 'loading', 'playing', 'paused', 'blocked', 'error']);
const maxTime = 7 * 86400;
const positive = n => Number.isSafeInteger(n) && n > 0;
const now = () => performance.now() / 1000;

function timeline(data) {
  const m = data.media;
  if (m === null) return { media: null, position: 0, playing: false, rate: 1 };
  if (!m || !['movie', 'tv'].includes(m.type) || !positive(m.id) ||
      !Number.isFinite(data.position) || data.position < 0 || data.position > maxTime ||
      typeof data.playing !== 'boolean' || !Number.isFinite(data.rate) || data.rate < 0.25 || data.rate > 4) return;
  const media = { type: m.type, id: m.id };
  if (m.type === 'tv') {
    if (!Number.isSafeInteger(m.season) || m.season < 0 || !positive(m.episode) || m.season > 10000 || m.episode > 100000) return;
    media.season = m.season;
    media.episode = m.episode;
  }
  // Never include stream URLs, credentials or local paths in the playback clock.
  return { media, position: data.position, playing: data.playing, rate: data.rate,
    waiting: !data.playing && data.waiting === true };
}

function allowed(req, origins) {
  const origin = req.headers.origin;
  if (origins.has(origin)) return true;
  try {
    const url = new URL(origin);
    return url.origin === origin && (
      (url.protocol === 'https:' && url.host === req.headers.host) ||
      (['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    );
  } catch { return false; }
}

function send(ws, message) {
  if (ws?.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > 64 * 1024) return ws.terminate();
  ws.send(JSON.stringify(message));
}

function reject(ws, reason) {
  send(ws, { op: 'error', reason });
  ws.close(4000, reason);
}

// One process owns all rooms. A deployment ends them. No media or account data
// is stored here and the private resume token is never included in an invite.
export function attachParties(server, {
  size = Number(process.env.PARTY_SIZE) || 8, maxRooms = 64, maxClients = 256,
  graceMs = 45_000, lifetimeMs = 12 * 3600_000,
  callOptions,
  origins = process.env.PARTY_ORIGINS ?? 'https://dreamrgirl.github.io,https://vesper.localhost,null',
} = {}) {
  const limit = Math.max(2, Math.min(32, Math.floor(size)));
  const trusted = new Set(origins.split(',').map(x => x.trim()).filter(Boolean));
  // Browser SDP offers often exceed 4 KiB. Only enrolled callers can send
  // these larger messages, and they have a separate budget from playback.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024, perMessageDeflate: false });
  const calls = callService(send, roster, callOptions);
  const rooms = new Map(), attempts = new Map();

  function upgrade(req, socket, head) {
    socket.on('error', () => socket.destroy());
    if (req.url !== '/api/party' || !allowed(req, trusted)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    if (wss.clients.size >= maxClients) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  }

  function broadcast(room, message) {
    for (const member of room.members.values()) send(member.ws, message);
  }

  function roster(room) {
    broadcast(room, {
      op: 'roster', limit, shared: room.host.shared, members: Array.from(room.members.values(), m => ({
        id: m.id, status: m.ws ? m.status : 'reconnecting',
        call: m.call, camera: m.camera || undefined,
      })),
    });
  }

  function state(room, viewer) {
    const { media, position, playing, rate } = room.clock;
    const running = playing && !!room.host.ws;
    return {
      op: 'state', media, playing: running, rate, waiting: room.clock.waiting === true,
      position: running ? position + (now() - room.at + viewer.delay) * rate : position,
    };
  }

  function sync(room, jump = false) {
    for (const member of room.members.values()) {
      if (member !== room.host && member.ws) send(member.ws, { ...state(room, member.ws), jump });
    }
  }

  function control(room, member, msg) {
    // The host remains the single clock writer. Forward only deliberate
    // transport commands for this title, never a guest's player events.
    const media = room.clock.media;
    if (member === room.host || !member.shared || !room.host.shared || !room.host.ws ||
        !media || msg.media?.type !== media.type || msg.media.id !== media.id ||
        msg.media.season !== media.season || msg.media.episode !== media.episode) return;
    const { action, position } = msg;
    if (action === 'seek') {
      if (!Number.isFinite(position) || position < 0 || position > maxTime) return;
    } else if (action !== 'play' && action !== 'pause') return;
    send(room.host.ws, { op: 'control', media, action, position: action === 'seek' ? position : undefined });
  }

  function end(room, reason) {
    clearTimeout(room.expiry);
    rooms.delete(room.code);
    for (const member of room.members.values()) {
      calls.reset(member);
      clearTimeout(member.timer);
      send(member.ws, { op: 'ended', reason });
      member.ws?.close(1000);
    }
    room.members.clear();
  }

  function remove(room, member) {
    if (member === room.host) return end(room, 'ended');
    calls.reset(member);
    clearTimeout(member.timer);
    room.members.delete(member.token);
    roster(room);
  }

  // Separate budgets for joining rooms and requesting paid relay credentials.
  function budget(address) {
    let count = attempts.get(address);
    if (!count || count.expires < now()) {
      if (attempts.size >= 4096) attempts.delete(attempts.keys().next().value);
      attempts.set(address, count = { n: 0, turn: 0, expires: now() + 60 });
    }
    return count;
  }

  function connect(ws, msg, address) {
    if (++budget(address).n > 60) return reject(ws, 'busy');
    let room, member;
    const create = msg.op === 'create';
    if (create) {
      if (rooms.size >= maxRooms) return reject(ws, 'busy');
      let code;
      do { code = makeCode(); } while (rooms.has(code));
      room = { code, members: new Map(), next: 0, clock: timeline({ media: null }), at: now() };
      room.expiry = setTimeout(() => end(room, 'expired'), lifetimeMs).unref();
      rooms.set(code, room);
    } else {
      room = rooms.get(msg.code);
      if (!room || !['join', 'resume'].includes(msg.op)) return reject(ws, 'missing');
      if (msg.op === 'resume') {
        member = room.members.get(msg.token);
        if (!member) return reject(ws, 'missing');
        clearTimeout(member.timer);
        if (member.ws) reject(member.ws, 'replaced');
        if (member === room.host && !member.ws) room.at = now();
      } else if (room.members.size >= limit) return reject(ws, 'full');
    }
    if (!member) {
      member = { id: room.next++, token: randomBytes(24).toString('base64url'), status: 'ready' };
      room.members.set(member.token, member);
      if (create) room.host = member;
    }
    member.shared = msg.shared === true;
    calls.reset(member);
    member.ws = ws;
    ws.seat = { room, member };
    send(ws, {
      op: 'joined', code: room.code, token: member.token, id: member.id,
      clock: state(room, ws), shared: room.host.shared, calls: true,
    });
    roster(room);
    if (member === room.host && !create) sync(room);
  }

  function disconnect(ws) {
    if (!ws.seat) return;
    const { room, member } = ws.seat;
    if (member.ws !== ws || !room.members.has(member.token)) return;
    if (member === room.host) {
      room.clock.position = state(room, { delay: 0 }).position;
      room.at = now();
    }
    member.ws = null;
    calls.reset(member);
    member.timer = setTimeout(() => remove(room, member), graceMs).unref();
    roster(room);
    if (member === room.host) sync(room);
  }

  function ping(ws) {
    ws.pingAt = now();
    ws.ping();
  }
  wss.on('connection', (ws, req) => {
    const forwarded = process.env.RENDER && req.headers['x-forwarded-for']?.split(',').at(-1).trim();
    const address = forwarded || req.socket.remoteAddress;
    const timeout = setTimeout(() => { if (!ws.seat) reject(ws, 'timeout'); }, 10_000).unref();
    ws.delay = 0;
    ws.on('error', () => ws.terminate());
    ws.on('close', () => { clearTimeout(timeout); disconnect(ws); });
    ws.on('pong', () => {
      if (ws.pingAt == null) return;
      ws.delay = Math.min(0.4, (now() - ws.pingAt) / 2);
      ws.pingAt = null;
    });
    ping(ws);
    let credits = 30, last = now(), iceCredits = 120, lastIce = now();
    ws.on('message', (raw, binary) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (binary || (raw.length > 4096 && !ws.seat?.member.call)) return reject(ws, 'invalid');
      let msg;
      try { msg = JSON.parse(raw); } catch { return reject(ws, 'invalid'); }
      if (!msg || typeof msg.op !== 'string') return reject(ws, 'invalid');
      if (msg.op === 'signal' && ws.seat?.member.call) {
        const { room, member } = ws.seat;
        iceCredits = Math.min(120, iceCredits + (now() - lastIce) * 15) - Math.ceil(raw.length / 4096);
        lastIce = now();
        if (iceCredits < 0) return reject(ws, 'invalid');
        if (member.ws === ws) calls.signal(room, member, msg);
        return;
      }
      credits = Math.min(30, credits + (now() - last) * 10) - 1;
      last = now();
      if (credits < 0 || raw.length > 4096) return reject(ws, 'invalid');
      if (!ws.seat) return connect(ws, msg, address);
      const { room, member } = ws.seat;
      if (member.ws !== ws) return;
      if (msg.op === 'leave') {
        remove(room, member);
        ws.close(1000);
      } else if (msg.op === 'status' && statuses.has(msg.status)) {
        if (member.status === msg.status) return;
        member.status = msg.status;
        roster(room);
      } else if (msg.op === 'sync' && member === room.host) {
        const clock = timeline(msg);
        if (!clock) return;
        room.clock = clock;
        room.at = now() - ws.delay;
        sync(room, msg.jump === true);
      } else if (msg.op === 'control') {
        control(room, member, msg);
      } else if (msg.op === 'call') {
        void calls.join(room, member, msg.active, budget(address));
      } else if (msg.op === 'camera') {
        calls.signal(room, member, msg);
      } else if (msg.op === 'refresh') {
        send(ws, state(room, ws));
      }
    });
  });
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (ws.pingAt != null) ws.terminate();
      else ping(ws);
    }
    for (const [address, count] of attempts) if (count.expires < now()) attempts.delete(address);
  }, 20_000).unref();
  function close() {
    server.off('upgrade', upgrade);
    server.off('close', close);
    clearInterval(heartbeat);
    for (const room of rooms.values()) end(room, 'ended');
    for (const ws of wss.clients) ws.terminate();
    wss.close();
  }
  server.on('upgrade', upgrade);
  server.once('close', close);
  return { close, clients: wss.clients, stats: () => ({ rooms: rooms.size, connections: wss.clients.size, limit }) };
}
