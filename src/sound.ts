export type Boost = 'off' | 'dialogue' | 'volume'

export function boostMode(value: unknown): Boost {
  return value === 'dialogue' || value === 'volume' ? value : 'off'
}

// Build the entire path before handing audio over to Web Audio. A media
// element can only be routed once, so Off uses a clean, unity-gain path.
export function boostGraph(ctx: BaseAudioContext) {
  const input = ctx.createGain()
  const dry = ctx.createGain()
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
  compressor.threshold.value = -23
  compressor.knee.value = 12
  compressor.ratio.value = 3
  compressor.attack.value = .004
  compressor.release.value = .22

  // Reserve 12 dB of headroom before the shaper. Leave normal samples
  // untouched and round huge transients toward a ceiling below full scale.
  trim.gain.value = .25
  const curve = new Float32Array(4097)
  for (let i = 0; i < curve.length; i++) {
    const x = 8 * i / (curve.length - 1) - 4
    const over = Math.abs(x) - .72
    curve[i] = over <= 0 ? x : Math.sign(x) * (.72 + .23 * Math.tanh(over / .23))
  }
  limit.curve = curve
  wet.gain.value = 0
  input.connect(dry).connect(ctx.destination)
  input.connect(bass).connect(voice).connect(compressor).connect(trim).connect(limit).connect(wet).connect(ctx.destination)
  return {
    input,
    set(mode: Boost) {
      const dialogue = mode === 'dialogue'
      const ramp = (param: AudioParam, value: number) => param.setTargetAtTime(value,ctx.currentTime,.009)
      ramp(bass.gain,dialogue ? -5 : 0)
      ramp(voice.gain,dialogue ? 3.5 : 0)
      ramp(dry.gain,mode === 'off' ? 1 : 0)
      ramp(wet.gain,mode === 'off' ? 0 : 1)
    },
  }
}

export class SoundBoost {
  private context?: AudioContext
  private graph?: ReturnType<typeof boostGraph>
  private attempt = 0
  private video: HTMLVideoElement
  mode: Boost = 'off'

  constructor(video: HTMLVideoElement) { this.video = video }

  get routed() { return !!this.graph }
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
    if (mode === 'off') {
      if (!this.graph && this.context) this.destroy()
      this.graph?.set(mode)
      this.mode = mode
      return true
    }
    if (!this.available) return false
    try {
      const ctx = this.context ??= new AudioContext({latencyHint:'interactive'})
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
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {})
    this.context = this.graph = undefined
    this.mode = 'off'
  }
}
