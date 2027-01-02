import type { Party, PartyEvent, CallMessage } from './party.ts'
import { CallPeer } from './call-peer.ts'

export type TalkMode = 'hold' | 'open'
export type Camera = {seat:number, track:MediaStreamTrack, local:boolean}
const modes = () => ({home:'open',movie:'hold'} as const)

// Safari chooses a page-wide audio route. Never force playback while a
// microphone is needed, and leave device/output selection to the OS.
type Session = {type:string}
function audioSession(): Session | undefined {
  try { return Reflect.get(navigator,'audioSession') } catch { return undefined }
}

export class PartyCall {
  private readonly party: Party
  private readonly peers = new Map<string,CallPeer>()
  private address = ''
  private ice: RTCIceServer[] = []
  private mic?: MediaStreamTrack
  steadyAudio = false
  private previousSession?: string
  private lens?: MediaStreamTrack
  private choice: Record<'home'|'movie',TalkMode> = modes()
  private open = false
  private held = false
  private generation = 0
  private advertised = false
  private paused = false
  private joinTimer = 0
  private readonly changed: () => void
  movie = false
  active = false
  microphonePending = false
  cameraPending = false
  error = ''

  constructor(party: Party, changed: () => void) {
    this.party = party
    this.changed = changed
    party.oncall = message => this.receive(message)
    window.addEventListener('pagehide',() => this.leave())
    document.addEventListener('visibilitychange',() => {
      if (document.hidden) this.release()
      if (this.active) this.publish()
    })
    window.addEventListener('blur',() => this.release())
  }

  get available() {
    return this.party.calls && window.isSecureContext && typeof RTCPeerConnection === 'function'
  }
  get mode() { return this.choice[this.movie ? 'movie' : 'home'] }
  private get wantsMic() { return this.mode === 'hold' ? this.held : this.open }

  private routeAudio(recording: boolean) {
    const session = audioSession()
    if (!session) return
    try {
      if (this.active) this.previousSession ??= session.type
      const type = this.active ? recording ? 'play-and-record' : 'playback' : this.previousSession
      if (type && session.type !== type) session.type = type
    } catch { /* The device may manage routing itself. */ }
    if (!this.active) this.previousSession = undefined
  }
  get talking() { return !!this.mic?.enabled && !this.mic.muted }
  get cameraOn() { return !!this.lens }
  get count() { return this.party.members.filter(m => m.call).length }
  get listeners() { return [...this.peers.values()].filter(p => p.connected).length }
  get blocked() { return [...this.peers.values()].some(p => p.blocked) }
  get trouble() { return [...this.peers.values()].some(p => p.trouble) }
  get cameras() {
    const views: Camera[] = []
    for (const peer of this.peers.values()) {
      if (peer.video) views.push({seat:peer.seat,track:peer.video,local:false})
    }
    if (this.lens && this.lens.enabled && !this.lens.muted)
      views.push({seat:this.party.id!,track:this.lens,local:true})
    return views
  }

  setMovie(value: boolean) {
    if (this.movie === value) return
    // Returning from a film must never silently open a held microphone.
    if (this.mode === 'hold') this.open = false
    this.held = false
    this.movie = value
    this.publish()
  }

  choose(mode: TalkMode) {
    this.held = false
    this.choice[this.movie ? 'movie' : 'home'] = mode
    this.open = mode === 'open'
    if (this.open && !this.mic) void this.capture('audio')
    this.publish()
  }

  toggleSteadyAudio() {
    if (!this.active) return
    // Opting in never starts capture. Keep only a mic the viewer already
    // opened in this call, and release it immediately on opt-out if muted.
    this.steadyAudio = !this.steadyAudio
    this.publish()
  }

  toggleMic() {
    if (this.mode !== 'open' || this.microphonePending) return
    this.open = !this.mic || !this.open
    if (this.open && !this.mic) void this.capture('audio')
    this.publish()
  }

  hold() {
    if (!this.active || this.mode !== 'hold' || this.held || document.hidden) return
    this.held = true
    if (!this.mic) void this.capture('audio')
    this.publish()
  }

  release() {
    if (!this.held) return
    this.held = false
    this.publish()
  }

  toggleCamera() {
    if (this.lens) this.remove(this.lens)
    else if (!this.cameraPending) void this.capture('video')
  }

  private async capture(kind: 'audio'|'video') {
    if (!this.active || !this.party.connected || (kind === 'audio' ? this.microphonePending : this.cameraPending)) return
    const audio = kind === 'audio'
    const generation = this.generation
    if (audio) {
      this.microphonePending = true
      this.routeAudio(true)
    } else this.cameraPending = true
    this.error = ''
    this.changed()
    try {
      const stream = await navigator.mediaDevices.getUserMedia(audio ? {
        audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:{ideal:1}},video:false,
      } : {
        audio:false,video:{facingMode:'user',width:{ideal:256,max:320},height:{ideal:192,max:240},frameRate:{ideal:12,max:15}},
      }).catch(error => {
        // Some phone cameras expose only larger capture sizes. Relax the
        // source once and downscale at the sender. Never retry a refusal.
        if (audio || error?.name !== 'OverconstrainedError' || generation !== this.generation || !this.active) throw error
        return navigator.mediaDevices.getUserMedia({
          audio:false,video:{facingMode:'user',width:256,height:192,frameRate:12},
        })
      })
      const track = stream.getTracks().find(t => t.kind === kind)
      if (generation !== this.generation || !this.active || !track ||
          (audio && !this.wantsMic)) {
        stream.getTracks().forEach(t => t.stop())
        return
      }
      track.enabled = false
      if (audio) {
        this.mic = track
        if ('contentHint' in track) track.contentHint = 'speech'
      } else {
        this.lens = track
        if ('contentHint' in track) track.contentHint = 'motion'
      }
      track.onended = () => this.remove(track)
      track.onmute = track.onunmute = () => this.publish()
      for (const peer of this.peers.values()) peer.update(kind)
    } catch (e) {
      if (generation !== this.generation) return
      const name = audio ? 'Microphone' : 'Camera'
      if (audio) this.open = false
      this.error = (e as Error).name === 'NotAllowedError'
        ? name + ' blocked. Allow access in site settings and try again.'
        : name + ' unavailable. Check your device and try again.'
    } finally {
      if (generation === this.generation) {
        if (audio) this.microphonePending = false
        else this.cameraPending = false
        this.publish()
      }
    }
  }

  private detach(track: MediaStreamTrack) {
    track.onended = track.onmute = track.onunmute = null
    track.stop()
    if (track === this.mic) { this.mic = undefined; this.open = this.held = false }
    else if (track === this.lens) this.lens = undefined
    for (const peer of this.peers.values()) peer.update(track.kind as 'audio'|'video')
  }

  private remove(track: MediaStreamTrack) {
    this.detach(track)
    this.publish()
  }

  private publish() {
    const enabled = !!this.address && this.active && !document.hidden && !this.paused
    // In steady mode mute sends silence on the same track, without changing
    // the audio session or renegotiating the WebRTC connection.
    if (!this.steadyAudio && this.mic && !this.wantsMic) this.detach(this.mic)
    if (this.mic) this.mic.enabled = enabled && this.wantsMic
    this.routeAudio(!!this.mic || (this.microphonePending && this.wantsMic))
    if (this.lens) this.lens.enabled = enabled
    const camera = enabled && !!this.lens && !this.lens.muted
    if (this.address && this.advertised !== camera) {
      this.advertised = camera
      this.party.camera(this.address,camera)
    }
    this.changed()
  }

  join(withMic: boolean) {
    if (!this.available || !this.party.connected || this.active) return
    this.active = true
    this.error = ''
    this.choice = modes()
    this.open = withMic && this.mode === 'open'
    this.enrol()
    if (this.open) void this.capture('audio')
    else this.routeAudio(false)
    this.changed()
  }

  private enrol() {
    this.party.call(true)
    clearTimeout(this.joinTimer)
    this.joinTimer = window.setTimeout(() => {
      if (this.active && !this.address) {
        this.leave()
        this.error = 'Couldn’t join the call. Try again.'
        this.changed()
      }
    },10000)
  }

  private receive(message: CallMessage) {
    if (!this.active || !this.party.connected) return
    if (message.op === 'call-ready') {
      clearTimeout(this.joinTimer)
      this.address = message.call
      this.ice = message.ice
      this.paused = false
      this.publish()
    } else if (message.to === this.address) this.peers.get(message.from)?.receive(message)
  }

  update(event: PartyEvent) {
    if (!this.active) return
    if (!this.party.code || !this.available) { this.leave(); return }
    if (event === 'reconnecting') {
      this.paused = true
      this.held = false
      this.resetLinks()
      this.publish()
    } else if (event === 'restored') this.enrol()
    else if (event === 'roster' && this.address) {
      const others = this.party.members.filter(m => m.call && m.id !== this.party.id)
      for (const [id,peer] of this.peers) {
        if (!others.some(m => m.call === id)) { peer.close(); this.peers.delete(id) }
      }
      for (const member of others) {
        const to = member.call!
        let link = this.peers.get(to)
        if (!link) {
          const from = this.address
          try {
            link = new CallPeer(member.id,to,this.party.id! < member.id,this.ice,{
              send:data => this.party.signal(from,to,data),
              track:kind => (kind === 'audio' ? this.mic : this.lens) ?? null,
              changed:this.changed,
            })
          } catch { this.error = 'Couldn’t start a call on this device.'; continue }
          this.peers.set(to,link)
        }
        link.camera = member.camera === true
        link.groupSize(others.length)
      }
      this.changed()
    }
  }

  listen() { for (const peer of this.peers.values()) peer.listen() }

  retry() {
    if (!this.active || !this.party.connected) return
    this.party.call(false)
    this.resetLinks()
    this.held = false
    this.publish()
    this.enrol()
  }

  private resetLinks() {
    clearTimeout(this.joinTimer)
    for (const peer of this.peers.values()) peer.close()
    this.peers.clear()
    this.address = ''
    this.ice = []
    this.advertised = false
  }

  leave() {
    if (!this.active) return
    this.generation++
    this.party.call(false)
    this.resetLinks()
    this.held = this.open = this.active = this.paused = this.steadyAudio = false
    this.microphonePending = this.cameraPending = false
    this.error = ''
    if (this.mic) this.detach(this.mic)
    if (this.lens) this.detach(this.lens)
    this.routeAudio(false)
    this.changed()
  }
}
