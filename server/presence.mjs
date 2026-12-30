import { createHash, timingSafeEqual } from 'node:crypto'

// The public client can only report its own activity. The owner reader is a
// native application and is authenticated separately from all browser traffic.
const states = ['browsing', 'paused', 'loading', 'playing']
const id = /^[a-f0-9]{32}$/
const lifetime = 90_000
const maxBody = 1536
const clean = (text, limit) => typeof text === 'string'
  ? text.normalize('NFC').replace(/[\p{Cc}\p{Bidi_Control}]/gu, '').trim().replace(/\s+/gu, ' ').slice(0,limit)
  : ''

function authenticated(req, verifier) {
  if (!verifier || req.headers.origin !== undefined || req.headers['sec-fetch-mode'] !== undefined) return false
  const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '')?.[1]
  return !!token && timingSafeEqual(createHash('sha256').update(token).digest(),verifier)
}

function accepts(req, origins, local) {
  const origin = req.headers.origin
  if (!origin || origin === 'null') return false
  if (origins.has(origin)) return true
  try {
    const url = new URL(origin)
    return origin === url.origin && (url.protocol === 'https:' && url.host === req.headers.host ||
      local && ['http:', 'https:'].includes(url.protocol) && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))
  } catch { return false }
}

export function presence({
  verifier, origins = 'https://dreamrgirl.github.io', local = false,
  clock = Date.now, maxTabs = 2048,
} = {}) {
  const owner = /^[a-f0-9]{64}$/.test(verifier || '') ? Buffer.from(verifier,'hex') : null
  const allowed = new Set(origins.split(',').map(s => s.trim()).filter(Boolean))
  const tabs = new Map()

  function sweep() {
    const cutoff = clock() - lifetime
    for (const [key,tab] of tabs) if (tab.seen <= cutoff) tabs.delete(key)
  }
  function update(data) {
    if (!data || typeof data !== 'object' || typeof data.tab !== 'string' || typeof data.browser !== 'string' ||
        !id.test(data.tab) || !id.test(data.browser) ||
        !Number.isSafeInteger(data.seq) || data.seq < 1) return 400
    const {tab,browser,seq,state} = data
    const old = tabs.get(tab)
    if (old && (old.browser !== browser || old.seq >= seq)) return 204
    if (!old && tabs.size >= maxTabs) { sweep(); if (tabs.size >= maxTabs) return 429 }
    const seen = clock()
    if (state === 'left') {
      // Ignore a delayed heartbeat arriving after pagehide, retaining no name or title.
      tabs.set(tab,{browser,seq,seen})
      return 204
    }
    const name = clean(data.name,32)
    if (!states.includes(state) || !name || !/[\p{L}\p{N}\p{Emoji_Presentation}]/u.test(name)) return 400
    const title = state === 'browsing' ? '' : clean(data.title,160)
    tabs.set(tab,{browser,seq,name,state,title,seen})
    return 204
  }
  function report() {
    sweep()
    const active = new Map()
    for (const entry of tabs.values()) {
      if (!entry.state) continue
      const last = active.get(entry.browser)
      if (!last || states.indexOf(entry.state) > states.indexOf(last.state) ||
          entry.state === last.state && entry.seen > last.seen) active.set(entry.browser,entry)
    }
    const now = clock()
    const viewers = Array.from(active.values(),({name,state,title,seen}) =>
      ({name,state,title,secondsAgo:Math.max(0,Math.floor((now-seen)/1000))}))
    viewers.sort((a,b) => a.name.localeCompare(b.name,undefined,{sensitivity:'base'}) ||
      states.indexOf(b.state) - states.indexOf(a.state))
    return {online:viewers.length,watching:viewers.filter(v => v.state === 'playing').length,viewers}
  }

  async function handle(req,res,path) {
    const end = code => { res.writeHead(code); res.end() }
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    if (path === '/api/owner/viewers') {
      if (req.method !== 'GET' || !authenticated(req,owner)) return end(404)
      res.setHeader('Content-Type','application/json; charset=utf-8')
      return res.end(JSON.stringify(report()))
    }
    if (path !== '/api/presence' || !accepts(req,allowed,local)) return end(403)
    res.setHeader('Vary','Origin')
    res.setHeader('Access-Control-Allow-Origin',req.headers.origin)
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods','POST')
      res.setHeader('Access-Control-Allow-Headers','Content-Type')
      return end(204)
    }
    if (req.method !== 'POST') return end(405)
    if (!/^text\/plain(?:;|$)/i.test(req.headers['content-type'] || '')) return end(415)
    if (Number(req.headers['content-length']) > maxBody) return end(413)
    try {
      const parts = []
      let bytes = 0
      for await (const part of req) {
        bytes += part.length
        if (bytes > maxBody) return end(413)
        parts.push(part)
      }
      end(update(JSON.parse(Buffer.concat(parts).toString('utf8'))))
    } catch { if (!res.headersSent) end(400) }
  }
  return {handle,sweep}
}
