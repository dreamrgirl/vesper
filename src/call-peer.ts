import type { CallSignal } from './party.ts'

type Kind = 'audio' | 'video'
interface PeerEvents {
  send(data: CallSignal): void
  track(kind: Kind): MediaStreamTrack | null
  changed(): void
}

// A single audio and video transceiver stay negotiated for the lifetime of
// the pair. Muting, changing cameras and moving into the film need no offers.
export class CallPeer {
  private readonly pc: RTCPeerConnection
  private readonly speaker = new Audio()
  private readonly offerer: boolean
  private readonly events: PeerEvents
  private readonly pending: RTCIceCandidateInit[] = []
  private chain = Promise.resolve()
  private closed = false
  private failed = false
  private restartTimer = 0
  private restarted = false
  private peers = 1
  private receiver?: MediaStreamTrack
  readonly seat: number
  readonly address: string
  camera = false
  blocked = false

  constructor(seat: number, address: string, offerer: boolean, iceServers: RTCIceServer[], events: PeerEvents) {
    this.seat = seat
    this.address = address
    this.offerer = offerer
    this.events = events
    const pc = this.pc = new RTCPeerConnection({iceServers,bundlePolicy:'max-bundle'})
    pc.onicecandidate = ({candidate}) => {
      if (candidate?.candidate && !this.closed) events.send({candidate:candidate.toJSON()})
    }
    pc.ontrack = ({track}) => {
      if (this.closed) return
      if (track.kind === 'audio') {
        // Keep audio independent of the visible camera and the movie's volume.
        this.speaker.srcObject = new MediaStream([track])
        this.listen()
      } else {
        this.receiver = track
        track.onmute = track.onunmute = track.onended = () => events.changed()
        events.changed()
      }
    }
    pc.onconnectionstatechange = () => {
      if (this.closed) return
      clearTimeout(this.restartTimer)
      if (pc.connectionState === 'connected') this.failed = this.restarted = false
      else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        this.restartTimer = window.setTimeout(() => {
          if (!this.restarted) this.restart()
          else this.problem()
        },pc.connectionState === 'failed' ? 250 : 4000)
      }
      events.changed()
    }
    if (offerer) {
      for (const kind of ['audio','video'] as const)
        pc.addTransceiver(events.track(kind) ?? kind,{direction:'sendrecv'})
      this.enqueue(() => this.offer(false))
    }
    this.timeout()
  }

  get connected() { return this.pc.connectionState === 'connected' }
  get trouble() { return this.failed }
  get video() {
    return this.camera && this.receiver?.readyState === 'live' && !this.receiver.muted ? this.receiver : undefined
  }

  listen() {
    if (!this.speaker.srcObject || this.closed) return
    void this.speaker.play().then(() => {
      if (this.blocked && !this.closed) { this.blocked = false; this.events.changed() }
    }).catch(() => {
      if (!this.closed) { this.blocked = true; this.events.changed() }
    })
  }

  private problem() {
    if (!this.closed) { this.failed = true; this.events.changed() }
  }

  private timeout() {
    clearTimeout(this.restartTimer)
    this.restartTimer = window.setTimeout(() => {
      if (!this.connected && !this.closed) this.problem()
    },16000)
  }

  private restart() {
    if (this.closed) return
    this.restarted = true
    this.timeout()
    if (this.offerer) this.enqueue(() => this.offer(true))
    else this.events.send({restart:true})
  }

  private enqueue(task: () => Promise<void>) {
    this.chain = this.chain.then(() => { if (!this.closed) return task() }).catch(() => this.problem())
  }

  private async offer(restart: boolean) {
    const pc = this.pc
    if (pc.signalingState !== 'stable') return
    await pc.setLocalDescription(await pc.createOffer({iceRestart:restart}))
    if (!this.closed) this.events.send({description:pc.localDescription!.toJSON()})
  }

  receive(data: CallSignal) {
    this.enqueue(async () => {
      const pc = this.pc
      if ('restart' in data) {
        if (this.offerer && !this.restarted) {
          this.restarted = true
          await this.offer(true)
        }
        return
      }
      if ('candidate' in data) {
        if (pc.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {})
        else if (this.pending.length < 64) this.pending.push(data.candidate)
        return
      }
      if (data.description.type !== (this.offerer ? 'answer' : 'offer')) return
      await pc.setRemoteDescription(data.description)
      if (this.closed) return
      for (const candidate of this.pending.splice(0)) await pc.addIceCandidate(candidate).catch(() => {})
      if (!this.offerer) {
        for (const transceiver of pc.getTransceivers()) {
          transceiver.direction = 'sendrecv'
          await transceiver.sender.replaceTrack(this.events.track(transceiver.receiver.track.kind as Kind))
        }
        await pc.setLocalDescription(await pc.createAnswer())
        if (!this.closed) this.events.send({description:pc.localDescription!.toJSON()})
      }
      await this.tune()
    })
  }

  update(kind: Kind) {
    this.enqueue(async () => {
      const sender = this.pc.getTransceivers().find(t => t.receiver.track.kind === kind)?.sender
      if (!sender) return
      await sender.replaceTrack(this.events.track(kind))
      await this.tune()
    })
  }

  groupSize(n: number) {
    if (this.peers === n) return
    this.peers = n
    this.enqueue(() => this.tune())
  }

  private async tune() {
    if (!this.pc.currentRemoteDescription || this.closed) return
    for (const {sender,receiver} of this.pc.getTransceivers()) {
      if (!sender.getParameters || !sender.setParameters) continue
      const audio = receiver.track.kind === 'audio'
      const params = sender.getParameters()
      if (!params.encodings?.length) continue
      const size = audio ? undefined : sender.track?.getSettings()
      for (const enc of params.encodings) {
        enc.maxBitrate = audio ? 36000 : Math.min(160000,Math.floor(480000 / this.peers))
        if (!audio) {
          enc.maxFramerate = this.peers > 3 ? 8 : 12
          enc.scaleResolutionDownBy = Math.max(1,(size?.width ?? 0)/320,(size?.height ?? 0)/240)
        }
        enc.priority = audio ? 'high' : 'low'
        enc.networkPriority = audio ? 'high' : 'low'
      }
      // Safari versions differ in which optional priorities they accept.
      // Retry the bitrate alone when the extra hints are unsupported.
      try { await sender.setParameters(params) }
      catch {
        const basic = sender.getParameters()
        if (!basic.encodings?.length) continue
        basic.encodings[0].maxBitrate = params.encodings[0].maxBitrate
        await sender.setParameters(basic).catch(() => {})
      }
    }
  }

  close() {
    this.closed = true
    clearTimeout(this.restartTimer)
    this.speaker.pause()
    this.speaker.srcObject = null
    if (this.receiver) this.receiver.onmute = this.receiver.onunmute = this.receiver.onended = null
    this.pc.ontrack = this.pc.onicecandidate = this.pc.onconnectionstatechange = null
    this.pc.close()
  }
}
