import { partyBase } from './api.ts'
import type { MediaType } from './catalog.ts'

export interface PartyMedia {
  type: MediaType
  id: number
  season?: number
  episode?: number
}
interface Clock {
  media: PartyMedia | null
  position: number
  playing: boolean
  rate: number
  waiting?: boolean
}
export type Transport = { media:PartyMedia, action:'play' | 'pause' }
  | { media:PartyMedia, action:'seek', position:number }
interface Seat { code: string, token: string, id: number }
type Status = 'ready' | 'loading' | 'playing' | 'paused' | 'blocked' | 'error'
interface Member { id: number, status: Status | 'reconnecting', call?: string, camera?: boolean }
export type CallSignal = { description: RTCSessionDescriptionInit } | { candidate: RTCIceCandidateInit } | { restart: true }
export type CallMessage = {op:'call-ready', call:string, ice:RTCIceServer[]}
  | ({op:'signal', from:string, to:string} & CallSignal)
export type PartyEvent = 'connecting' | 'joined' | 'restored' | 'state' | 'roster' | 'reconnecting' | 'ended' | 'left' | 'error'
const sessionKey = 'vesper.party.' + partyBase
const lobby = (): Clock => ({ media: null, position: 0, playing: false, rate: 1 })
const messages: Record<string,string> = {
  missing: 'Room not found. Check the code or ask the host for a new one.',
  full: 'This room is full. Try again when someone leaves.',
  busy: 'Too many requests. Try again in a minute.',
  replaced: 'This seat is open in another tab.',
  ended: 'The host ended the watch party.',
  expired: 'This watch party has expired.',
  lost: 'Lost the party connection. Try joining again.',
  offline: 'Can’t connect to watch parties. Check your connection and try again.',
}

export function parseCode(text: string) {
  const value = text.trim().split('#party=').pop()!.replace(/[-\s]/g,'').toUpperCase()
  return /^[A-HJ-NP-Z2-9]{8}$/.test(value) ? value : ''
}
export function displayCode(code: string) {
  return code.slice(0,4) + '-' + code.slice(4)
}

function storedSeat(): Seat | undefined {
  try {
    const seat = JSON.parse(sessionStorage.getItem(sessionKey) || 'null')
    if (seat && parseCode(seat.code) && typeof seat.token === 'string' && Number.isSafeInteger(seat.id)) return seat
  } catch { /* A viewer can still join with session storage disabled. */ }
}

// Only the server knows the other seats. A code grants a new guest seat,
// never the host's authority, file paths, credentials or resolved media URLs.
export class Party {
  private seat?: Seat
  private socket?: WebSocket
  private received = 0
  private retry = 0
  private timeout = 0
  private attempts = 0
  private disconnected = 0
  private lastStatus?: Status
  clock = lobby()
  members: Member[] = []
  limit = 8
  phase: 'idle' | 'connecting' | 'connected' | 'reconnecting' = 'idle'
  message = ''
  shared = false
  calls = false
  oncall: (message: CallMessage) => void = () => {}
  jump = false
  oncontrol: (request: Transport) => void = () => {}
  onchange: (event: PartyEvent) => void = () => {}

  get code() { return this.seat?.code ?? '' }
  get id() { return this.seat?.id }
  get host() { return this.id === 0 }
  get guest() { return !!this.seat && !this.host }
  get connected() { return this.phase === 'connected' }
  get position() {
    const elapsed = this.clock.playing && this.connected ? (performance.now() - this.received) / 1000 : 0
    return this.clock.position + elapsed * this.clock.rate
  }
  get canResume() { return !!storedSeat() }

  restore() {
    const seat = storedSeat()
    if (seat && this.phase === 'idle') this.connect({op:'resume',code:seat.code,token:seat.token})
  }
  enter(invite?: string) {
    if (this.phase !== 'idle') return
    if (invite !== undefined) this.connect({op:'join',code:parseCode(invite)})
    else this.connect({op:'create'})
  }

  private send(data: object) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(data))
  }
  call(active: boolean) {
    if (this.calls && this.connected) this.send({op:'call',active})
  }
  signal(from: string, to: string, data: CallSignal) {
    if (this.calls && this.connected) this.send({op:'signal',from,to,...data})
  }
  camera(from: string, on: boolean) {
    if (this.calls && this.connected) this.send({op:'camera',from,on})
  }
  private update(clock: Clock) {
    this.clock = clock
    this.received = performance.now()
  }
  publish(clock: Clock, jump = false) {
    if (!this.host || !this.connected) return
    this.update(clock)
    this.send({op:'sync',...clock,jump})
  }
  control(action: Transport['action'], position?: number) {
    if (!this.guest || !this.shared || !this.connected || !this.clock.media) return
    this.send({op:'control',media:this.clock.media,action,position})
  }
  clearTitle() {
    this.publish(lobby())
    this.status('ready')
  }
  status(status: Status) {
    if (!this.connected || this.lastStatus === status) return
    this.lastStatus = status
    this.send({op:'status',status})
  }
  refresh() {
    if (this.guest && this.connected) this.send({op:'refresh'})
  }
  leave() {
    this.send({op:'leave'})
    this.finish('left')
  }

  private finish(event: 'ended' | 'left' | 'error', reason = '') {
    clearTimeout(this.timeout)
    clearTimeout(this.retry)
    const socket = this.socket
    this.socket = undefined
    socket?.close()
    this.phase = 'idle'
    this.attempts = 0
    this.seat = undefined
    this.calls = this.shared = this.jump = false
    this.members = []
    this.update(lobby())
    this.message = reason ? Object.hasOwn(messages,reason) ? messages[reason] : messages.offline : ''
    try { sessionStorage.removeItem(sessionKey) } catch { /* Optional. */ }
    this.onchange(event)
  }

  private reconnect() {
    if (!this.seat) return this.finish('error','offline')
    if (this.phase !== 'reconnecting') {
      this.update({...this.clock,position:this.position})
      this.disconnected = performance.now()
      this.phase = 'reconnecting'
      this.onchange('reconnecting')
    }
    if (performance.now() - this.disconnected > 44_000) return this.finish('ended','lost')
    this.retry = window.setTimeout(() => {
      if (this.seat) this.connect({op:'resume',code:this.seat.code,token:this.seat.token})
    }, Math.min(4000, 450 * 2 ** this.attempts++) + Math.random() * 250)
  }

  private connect(hello: {op: 'create'|'join'|'resume', code?: string, token?: string}) {
    if (!this.seat) {
      this.phase = 'connecting'
      this.message = ''
      this.onchange('connecting')
    }
    let socket: WebSocket
    try { socket = new WebSocket(partyBase.replace(/^http/,'ws') + '/api/party') }
    catch { this.reconnect(); return }
    this.socket = socket
    this.timeout = window.setTimeout(() => socket.close(), this.seat ? 7000 : 75_000)
    socket.onopen = () => { if (this.socket === socket) this.send({...hello,shared:true}) }
    socket.onclose = () => {
      if (this.socket !== socket) return
      clearTimeout(this.timeout)
      this.socket = undefined
      this.reconnect()
    }
    socket.onmessage = event => {
      if (this.socket !== socket) return
      let msg
      try { msg = JSON.parse(event.data) } catch { return this.finish('error','offline') }
      switch (msg?.op) {
        case 'error': case 'ended':
          this.finish(this.seat ? 'ended' : 'error',msg.reason)
          break
        case 'joined':
          clearTimeout(this.timeout)
          this.attempts = 0
          this.lastStatus = undefined
          this.calls = msg.calls === true
          this.shared = msg.shared === true
          this.jump = false
          this.seat = {id:msg.id,code:msg.code,token:msg.token}
          try { sessionStorage.setItem(sessionKey,JSON.stringify(this.seat)) } catch { /* Optional. */ }
          this.update(msg.clock)
          this.phase = 'connected'
          this.onchange(hello.op === 'resume' ? 'restored' : 'joined')
          break
        case 'roster':
          this.members = msg.members
          this.limit = msg.limit
          this.shared = msg.shared === true
          this.onchange('roster')
          break
        case 'call-ready': case 'signal':
          if (this.connected && this.calls) this.oncall(msg)
          break
        case 'control':
          if (this.host && this.shared && msg.media) this.oncontrol(msg)
          break
        case 'state':
          // During steady playback, a repeated pre-resume timestamp is not
          // a new clock origin. Pauses, deliberate seeks and title changes win.
          if (this.shared && !msg.jump && msg.playing && this.clock.playing &&
              msg.position <= this.clock.position && msg.rate === this.clock.rate &&
              msg.media?.type === this.clock.media?.type && msg.media?.id === this.clock.media?.id &&
              msg.media?.season === this.clock.media?.season && msg.media?.episode === this.clock.media?.episode) break
          this.jump = msg.jump === true
          this.update({media:msg.media,playing:msg.playing,rate:msg.rate,position:msg.position,waiting:msg.waiting})
          this.onchange('state')
          this.jump = false
          break
      }
    }
  }
}
