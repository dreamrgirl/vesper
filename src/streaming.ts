import { dashModule, hlsModule } from './assets.ts'
import type { Stream } from './api.ts'

interface Events {
  loading(): void
  ready(play: boolean): void
  changed(): void
  failed(): void
  notice(text: string): void
}

export type Quality = {height: number, source: number, language?: string}
const language = (s: Stream) => (s.language_code || s.language).toLowerCase()
export type AudioChoice = {language:string,server:string,provider:string}
export function audioChoice(s: Stream): AudioChoice {
  return {language:language(s),server:s.server,provider:s.providerName}
}

// Prefer a representation of the current stream. If a different server is
// required, keep the current language when possible and label language changes.
export function qualityChoices(streams: Stream[], index: number, levels: number[]) {
  const options = new Map<number,Quality>()
  const current = streams[index]
  if (!current) return []
  for (const height of levels) if (height > 0) options.set(height,{height,source:index})
  const order = [index, ...streams.map((_,i) => i).filter(i => i !== index)
    .sort((a,b) => Number(language(streams[b]) === language(current)) - Number(language(streams[a]) === language(current)))]
  for (const source of order) {
    const stream = streams[source]
    const height = stream.height
    if (!height || options.has(height) || (source === index && levels.length)) continue
    options.set(height,{height,source,language:language(stream) === language(current) ? undefined : stream.language})
  }
  return [...options.values()].sort((a,b) => b.height - a.height)
}

interface Adaptive {
  destroy(): void
  select(height?: number): void
}

// One instance lives for one title or episode. An individual attachment has
// a shorter lifetime, so late events from the old server never affect the new one.
export class StreamingSession {
  readonly streams: Stream[] = []
  index = -1
  height?: number
  levels: number[] = []
  private engine?: Adaptive
  private binding?: AbortController
  private attempted = new Set<string>()
  private complete = false
  private at: number
  private playWhenReady = true
  private readonly video: HTMLVideoElement
  private readonly events: Events
  private timer = 0
  private stopped = false
  state: 'resolving'|'loading'|'ready'|'failed' = 'resolving'

  constructor(video: HTMLVideoElement, at: number, events: Events) {
    this.video = video
    this.at = at
    this.events = events
  }

  get current() { return this.streams[this.index] }
  get qualities() { return qualityChoices(this.streams,this.index,this.levels) }

  receive(streams: Stream[], final: boolean, preferred?: AudioChoice) {
    if (this.stopped) return
    this.complete = final
    for (const source of streams) {
      const index = this.streams.findIndex(s => s.key === source.key)
      if (index === -1) this.streams.push(source)
      else this.streams[index] = source
    }
    if (this.state === 'resolving') {
      const sameAudio = (s: Stream) => language(s) === preferred?.language
      let i = -1
      // Only make an initial choice. A late partial refresh must not take
      // control away from a viewer who has already started watching.
      if (this.index < 0 && preferred) {
        i = this.streams.findIndex(s => sameAudio(s) && s.server === preferred.server && s.providerName === preferred.provider)
        if (i < 0) i = this.streams.findIndex(sameAudio)
      }
      if (i >= 0) this.attach(i)
      else this.tryAnother()
    }
    this.events.changed()
  }

  choose(index: number, height?: number) {
    if (!this.streams[index] || this.stopped) return
    if (index === this.index && this.state === 'ready') {
      this.height = height
      this.engine?.select(height)
      this.events.changed()
      return
    }
    this.capture()
    this.attempted.clear()
    this.attach(index,height)
  }

  quality(height?: number) {
    if (!this.current) return
    if (height === undefined) {
      // Progressive files have no internal ABR. Auto returns to the best
      // matching language in the server's original ranking.
      const top = this.streams.findIndex(s => language(s) === language(this.current))
      this.choose(this.levels.length > 1 || top < 0 ? this.index : top)
      return
    }
    const target = this.qualities.find(q => q.height === height)
    if (target) this.choose(target.source,height)
  }

  togglePending() {
    this.playWhenReady = !this.playWhenReady
    this.events.notice(this.playWhenReady ? 'Play when ready' : 'Paused')
  }

  private capture() {
    if (this.state !== 'ready') return
    if (Number.isFinite(this.video.currentTime)) this.at = this.video.currentTime
    this.playWhenReady = !this.video.paused && !this.video.ended
  }
  private tryAnother() {
    const available = (s: Stream) => !this.attempted.has(s.key)
    let index = this.current ? this.streams.findIndex(s => available(s) && language(s) === language(this.current)) : -1
    if (index < 0) index = this.streams.findIndex(available)
    if (index !== -1) {
      if (this.attempted.size) this.events.notice('Trying ' + this.streams[index].server)
      this.attach(index)
    } else if (this.complete) {
      this.state = 'failed'
      this.events.failed()
    } else this.events.loading()
  }
  private detach() {
    clearTimeout(this.timer)
    this.binding?.abort()
    this.binding = undefined
    this.engine?.destroy()
    this.engine = undefined
    this.video.pause()
    this.video.removeAttribute('src')
    this.video.load()
  }
  destroy() {
    this.stopped = true
    this.detach()
  }

  private attach(index: number, height?: number) {
    this.state = 'loading'
    this.detach()
    this.index = index
    this.height = height
    this.levels = []
    this.attempted.add(this.current.key)
    this.binding = new AbortController()
    const {signal} = this.binding
    const v = this.video
    const fail = () => queueMicrotask(() => {
      if (signal.aborted || this.stopped) return
      this.capture()
      this.state = 'resolving'
      this.detach()
      this.tryAnother()
    })
    // Leave ordinary bitrate changes to the engine. Only abandon a stalled
    // server if there is an untried copy in the same audio language.
    let stalled = 0
    const clearStall = () => { clearTimeout(stalled); stalled = 0 }
    const watchStall = () => {
      if (stalled) return
      const at = v.currentTime
      stalled = window.setTimeout(() => {
        stalled = 0
        if (signal.aborted || v.ended || v.readyState >= 3 ||
            (this.state === 'ready' ? v.paused : !this.playWhenReady)) return
        if (Math.abs(v.currentTime - at) < .1 &&
            this.streams.some(s => !this.attempted.has(s.key) && language(s) === language(this.current))) fail()
        else watchStall()
      },8000)
    }
    signal.addEventListener('abort',clearStall,{once:true})
    v.addEventListener('waiting',watchStall,{signal})
    v.addEventListener('stalled',watchStall,{signal})
    v.addEventListener('playing',clearStall,{signal})
    v.addEventListener('canplay',clearStall,{signal})
    watchStall()
    this.events.loading()
    this.events.changed()
    this.timer = window.setTimeout(fail,25000)
    v.addEventListener('error',() => { if (v.error) fail() },{signal})
    v.addEventListener('loadedmetadata',() => {
      if (signal.aborted || this.stopped) return
      const end = Number.isFinite(v.duration) ? v.duration : Infinity
      if (this.at > 0 && this.at < end - .2 && Math.abs(v.currentTime - this.at) > .05) v.currentTime = this.at
      v.playbackRate = v.defaultPlaybackRate
      this.state = 'ready'
      this.events.ready(this.playWhenReady)
    },{signal,once:true})
    v.addEventListener('canplay',() => clearTimeout(this.timer),{signal,once:true})
    const { kind, play_url } = this.current
    if (kind === 'file') v.src = play_url
    else if (kind === 'dash') void this.dash(play_url,signal,fail).catch(fail)
    else void this.hls(play_url,signal,fail).catch(fail)
  }

  private variants(heights: number[]) {
    this.levels = [...new Set(heights.filter(h => h > 0 && Number.isFinite(h)))]
    if (this.height && !this.levels.includes(this.height)) this.height = undefined
    if (this.height) this.engine?.select(this.height)
    this.events.changed()
  }

  private async hls(url: string, signal: AbortSignal, fail: () => void) {
    const {default:Hls} = await hlsModule()
    if (signal.aborted) return
    if (!Hls.isSupported()) {
      if (this.video.canPlayType('application/vnd.apple.mpegurl')) this.video.src = url
      else fail()
      return
    }
    const hls = new Hls({
      // Start with a real playable segment at the lowest level, then let ABR
      // ramp up using measured throughput. Never download a throwaway probe.
      startPosition:this.at || -1, startLevel:0, testBandwidth:false,
      backBufferLength:30, maxBufferLength:30, maxMaxBufferLength:45, maxBufferSize:24 * 1024 * 1024,
      enableWebVTT:false, enableIMSC1:false, enableCEA708Captions:false,
      renderTextTracksNatively:false,
    })
    this.engine = {
      destroy: () => hls.destroy(),
      select: height => {
        if (!height) { hls.nextLevel = -1; return }
        const level = hls.levels.findIndex(l => l.height === height)
        if (level >= 0) hls.currentLevel = level
      },
    }
    hls.on(Hls.Events.ERROR,(_,data) => { if (data.fatal) fail() })
    hls.on(Hls.Events.MANIFEST_PARSED,() => {
      if (!signal.aborted) this.variants(hls.levels.map(l => l.height))
    })
    hls.on(Hls.Events.MEDIA_ATTACHED,() => { if (!signal.aborted) hls.loadSource(url) })
    hls.attachMedia(this.video)
  }

  private async dash(url: string, signal: AbortSignal, fail: () => void) {
    const {MediaPlayer} = await dashModule()
    if (signal.aborted) return
    const dash = MediaPlayer().create()
    this.engine = {
      destroy: () => dash.destroy(),
      select: height => {
        dash.updateSettings({streaming:{abr:{autoSwitchBitrate:{video:!height}}}})
        if (height) {
          const rep = dash.getRepresentationsByType('video').find(r => r.height === height)
          if (rep) dash.setRepresentationForTypeById('video',rep.id,true)
        }
      },
    }
    dash.updateSettings({ streaming:{
      text:{defaultEnabled:false}, abr:{initialBitrate:{video:1000}},
      buffer:{initialBufferLevel:1.5,bufferTimeAtTopQuality:30,bufferTimeAtTopQualityLongForm:45},
    }, debug:{logLevel:0} })
    dash.on(MediaPlayer.events.ERROR,fail)
    dash.on(MediaPlayer.events.STREAM_INITIALIZED,() => {
      if (!signal.aborted) this.variants(dash.getRepresentationsByType('video').map(v => v.height))
    })
    dash.initialize(this.video,url,false,this.at)
  }
}
