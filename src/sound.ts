export const boostLevels = ['off','medium','high'] as const
export type Strength = typeof boostLevels[number]
export interface Boost { dialogue: Strength, volume: Strength }
export type Effect = keyof Boost
export const boosting = (mode: Boost) => mode.dialogue !== 'off' || mode.volume !== 'off'

export function boostMode(value?: unknown): Boost {
  // Also read the one-effect presets from older players.
  const level = (key: Effect): Strength => {
    if (value === key) return 'medium'
    const v = (value as Partial<Boost> | undefined)?.[key]
    return v === 'high' || v === 'medium' ? v : 'off'
  }
  return {dialogue:level('dialogue'),volume:level('volume')}
}

// Build the entire path before handing audio over to Web Audio. A media
// element can only be routed once, so Off uses a clean, unity-gain path.
export function boostGraph(ctx: BaseAudioContext) {
  const input = ctx.createGain()
  const dry = ctx.createGain()
  // Add the common, speech-band part of the left and right channels back
  // into both sides. Leave a stereo path for off-centre voices and effects.
  const center = ctx.createGain()
  center.channelCountMode = 'explicit'
  center.channelCount = 1
  center.gain.value = 0
  const lowCut = ctx.createBiquadFilter()
  lowCut.type = 'highpass'
  lowCut.frequency.value = 160
  const highCut = ctx.createBiquadFilter()
  highCut.type = 'lowpass'
  highCut.frequency.value = 5300
  const bass = ctx.createBiquadFilter()
  const voice = ctx.createBiquadFilter()
  const compressor = ctx.createDynamicsCompressor()
  const trim = ctx.createGain()
  const limit = ctx.createWaveShaper()
  const wet = ctx.createGain()
  bass.type = 'lowshelf'
  bass.frequency.value = 220
  voice.type = 'peaking'
  voice.frequency.value = 2400
  voice.Q.value = .8
  compressor.threshold.value = -26
  compressor.knee.value = 12
  compressor.ratio.value = 4.5
  compressor.attack.value = .004
  compressor.release.value = .22

  // Move gain ahead of a soft ceiling on the final mix. Keep the unprocessed
  // path at unity and ramp each change to avoid clicks.
  trim.gain.value = .25
  const curve = new Float32Array(4097)
  for (let i = 0; i < curve.length; i++) {
    const x = 8 * i / (curve.length - 1) - 4
    const over = Math.abs(x) - .65
    curve[i] = over <= 0 ? x : Math.sign(x) * (.65 + .24 * Math.tanh(over / .24))
  }
  limit.curve = curve
  wet.gain.value = 0
  input.connect(dry).connect(ctx.destination)
  input.connect(center).connect(lowCut).connect(highCut).connect(bass)
  input.connect(bass).connect(voice).connect(compressor).connect(trim).connect(limit).connect(wet).connect(ctx.destination)
  return {
    input,
    set(mode: Boost) {
      const d = boostLevels.indexOf(mode.dialogue), g = boostLevels.indexOf(mode.volume)
      const ramp = (param: AudioParam, value: number) => param.setTargetAtTime(value,ctx.currentTime,.015)
      ramp(center.gain,[0,.46,.95][d])
      ramp(bass.gain,[0,-5,-9][d])
      ramp(voice.gain,[0,2.4,4][d])
      // Dialogue already adds energy to the centre. Leave headroom when
      // stacking the two effects so a loud mix doesn't sit on the limiter.
      const gainDb = [0,.75,2.25][d] + (d ? [0,1.5,3] : [0,2.2,5.5])[g]
      ramp(trim.gain,.25 * 10 ** (gainDb / 20))
      ramp(dry.gain,boosting(mode) ? 0 : 1)
      ramp(wet.gain,boosting(mode) ? 1 : 0)
    },
  }
}

export class SoundBoost {
  private context?: AudioContext
  private graph?: ReturnType<typeof boostGraph>
  private attempt = 0
  private video: HTMLVideoElement
  mode: Boost = boostMode()

  private readonly changed: () => void
  constructor(video: HTMLVideoElement, changed: () => void) {
    this.video = video
    this.changed = changed
  }

  get routed() { return !!this.graph }
  get interrupted() { return !!this.graph && this.context?.state !== 'running' }
  get available() {
    const v = this.video
    // Native playlists and cross-origin files without CORS must keep the
    // browser's normal output. Routing those can produce permanent silence.
    return typeof AudioContext === 'function' && v.readyState >= 2 &&
      (v.currentSrc.startsWith('blob:') || !!v.srcObject || v.crossOrigin === 'anonymous')
  }

  resume() {
    const ctx = this.context
    if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume().catch(() => {})
  }

  async set(mode: Boost) {
    const id = ++this.attempt
    if (!boosting(mode)) {
      if (!this.graph && this.context) this.destroy()
      this.graph?.set(mode)
      this.mode = mode
      return true
    }
    if (!this.available) return false
    try {
      const ctx = this.context ??= new AudioContext({latencyHint:'interactive'})
      ctx.onstatechange = () => { if (this.context === ctx && this.graph) this.changed() }
      if (ctx.state !== 'running') {
        let timer = 0
        try {
          await Promise.race([ctx.resume(),new Promise<void>(resolve => { timer = window.setTimeout(resolve,800) })])
        } finally { clearTimeout(timer) }
      }
      if (id !== this.attempt || ctx.state !== 'running' || !this.available) return false
      if (!this.graph) {
        const graph = boostGraph(ctx)
        ctx.createMediaElementSource(this.video).connect(graph.input)
        this.graph = graph
      }
      this.graph.set(mode)
      this.mode = mode
      return true
    } catch {
      return false
    } finally {
      if (id === this.attempt && !this.graph) this.destroy()
    }
  }

  destroy() {
    this.attempt++
    const ctx = this.context
    if (ctx) ctx.onstatechange = null
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {})
    this.context = this.graph = undefined
    this.mode = boostMode()
  }
}
