import { dashModule, hlsModule } from './assets.ts'
import type { SourceStatus, Stream } from './api.ts'
import type { StreamLink } from './stream-link.ts'
import { bitrateSelector, isFullHD, type Dimensions } from './quality.ts'
import { languageName, pixels } from '../server/languages.mjs'
import { initialSource, language, orderedSources, trackCode, trackSource, type AudioChoice } from './audio.ts'

interface Events {
  plainVideo(): HTMLVideoElement
  loading(): void
  ready(play: boolean): void
  changed(): void
  failed(): void
  notice(text: string): void
}

export type Quality = Dimensions & {source: number, advertised?: boolean}

// A quality change must not also be a language change.
export function qualityChoices(streams: Stream[], index: number, levels: Dimensions[]) {
  const options = new Map<number,Quality>()
  const current = streams[index]
  if (!current) return []
  for (const level of levels) if (level.height > 0) options.set(level.height,{...level,source:index})
  const order = [index, ...orderedSources(streams).filter(({s,i}) =>
    i !== index && language(s) === language(current)).map(({i}) => i)]
  for (const source of order) {
    const stream = streams[source]
    const height = stream.height
    if (!height || options.has(height) || (source === index && levels.length)) continue
    options.set(height,{height,width:stream.width || 0,source,advertised:true})
  }
  return [...options.values()].sort((a,b) => b.height - a.height)
}

interface Adaptive {
  destroy(): void
  enableAuto?(): void
  safeThroughputKbps?(): number
  rejectedDashTrack?(): string | undefined
}

function eligible(width: number, height: number) {
  return !height || (!width && height >= 720) || isFullHD({width,height})
}

// One instance lives for one title or episode. An individual attachment has
// a shorter lifetime, so late events from the old server never affect the new one.
export class StreamingSession {
  readonly streams: Stream[] = []
  index = -1
  height?: number
  best = true
  minimumHD = false
  original = ''
  status?: SourceStatus
  private upgrade?: {index:number, size:Dimensions, useLower:boolean, richer:boolean}
  private segments: {start:number, end:number, bps:number}[] = []
  private lower = new Map<string,Dimensions>()
  private useLower = false
  unsupported?: 'HLS' | 'DASH'
  actual?: Dimensions
  rejectedResolution?: Dimensions
  levels: Dimensions[] = []
  private engine?: Adaptive
  private dashStartKbps?: number
  private binding?: AbortController
  private attempted = new Set<string>()
  private failedDirect = new Set<string>()
  private activeDirect = false
  private pasted = false
  private complete = false
  private rejectedByManifest = false
  private preferredLanguage?: string
  private manualSource = false
  private triedLighter = false
  private at: number
  private playWhenReady = true
  private video: HTMLVideoElement
  private readonly events: Events
  private timer = 0
  private stopped = false
  state: 'resolving'|'loading'|'ready'|'failed' = 'resolving'

  constructor(video: HTMLVideoElement, at: number, events: Events) {
    this.video = video
    this.at = at
    this.events = events
  }

  // A pasted link is a deliberate single-source selection. It never goes
  // through the resolver, including on failure or a language change.
  openLink({url, kind}: StreamLink) {
    this.pasted = this.complete = true
    this.best = false
    this.streams.push({
      key:'link', kind, play_url:url, providerName:'Direct link',
      server:kind === 'file' ? 'MP4' : kind.toUpperCase(),
      language:'Default audio', language_code:'', original:null,
    })
    this.choose(0)
  }

  get isLink() { return this.pasted }
  get usingDirect() { return this.activeDirect }
  get current() { return this.streams[this.index] }
  get qualities() { return qualityChoices(this.streams,this.index,this.levels) }
  // Match a measured segment to the playhead. Download speed and the
  // advertised maximum of a master playlist are different measurements.
  get segmentBitrate() {
    const t = this.video.currentTime
    return this.segments.find(s => s.start <= t && t < s.end)?.bps
  }
  private segment(start: number, duration: number, bytes: number) {
    if (!Number.isFinite(start) || !(duration > 0 && bytes > 0)) return
    this.segments.unshift({start,end:start+duration,bps:bytes*8/duration})
    if (this.segments.length > 64) this.segments.pop()
  }
  get automatic() { return !(this.pasted && this.current?.kind === 'file') && !this.best && !this.minimumHD && !this.height }
  get audioUnavailable() { return !this.pasted && !!this.streams.length && this.state === 'failed' && !this.streams.some(s => s.original === true) }
  get originalName() { return languageName(this.original) }
  private get requiresHD() { return this.minimumHD || this.manualHD || (this.best && !this.useLower) }
  private manualHD = false
  get hdUnavailable() { return this.requiresHD && (this.rejectedByManifest || Boolean(this.rejectedResolution)) }

  receive(streams: Stream[], final: boolean, preferred?: AudioChoice, original?: string, status?: SourceStatus) {
    if (this.stopped) return
    const pending = !!this.status?.pending.length
    this.status = status
    this.complete = final
    if (original) this.original = original
    for (const source of streams) {
      const index = this.streams.findIndex(s => s.key === source.key)
      if (index === -1) this.streams.push(source)
      else this.streams[index] = source
    }
    // A late original can recover an empty result or a failed source.
    // Never start a dub simply because the final lookup has finished.
    if (this.state === 'failed' && pending) {
      if (this.index < 0 && initialSource(this.streams,preferred) >= 0) this.state = 'resolving'
      else if (this.index >= 0 && streams.some(s => language(s) === this.preferredLanguage)) {
        this.useLower = false
        this.state = 'resolving'
      } else if (!status?.pending.length || (streams.length && this.streams.length === streams.length)) {
        this.events.failed()
      }
    }
    // A late upgrade may use a different encode. Keep the current server
    // available until the replacement passes the decoded resolution check.
    if (streams.length && final && this.best && !this.manualSource && !this.triedLighter &&
        !this.upgrade && !preferred && this.current && (this.state === 'ready' || this.state === 'loading')) {
      const next = initialSource(this.streams)
      const top = this.streams[next]
      const currentPixels = this.actual ? pixels(this.actual) : pixels(this.current)
      const kbps = this.engine?.safeThroughputKbps?.()
      const fits = !top?.bandwidth || !kbps || top.bandwidth * Math.max(1,this.video.playbackRate) <= kbps * 1000
      const richer = !!top && pixels(top) === currentPixels && !!this.current.bandwidth &&
        (top?.bandwidth ?? 0) > this.current.bandwidth * 1.25
      if (top && top !== this.current && fits && language(top) === this.preferredLanguage &&
          (pixels(top) > currentPixels || richer) && !this.attempted.has(this.sourceKey(top))) {
        this.capture()
        if (this.actual && this.state === 'ready') this.upgrade = {index:this.index,size:this.actual,useLower:this.useLower,richer}
        else this.attempted.delete(this.sourceKey(this.current))
        this.useLower = !isFullHD({width:top.width || 0,height:top.height || 0})
        this.attach(next)
      }
    }
    if (this.state === 'resolving') {
      if (this.index >= 0) this.tryAnother()
      else {
        const i = initialSource(this.streams,preferred)
        const first = this.streams[i]
        // An early dub or SD copy must not win a race against the original.
        // A manual selection can start immediately while providers finish.
        if (first && (final || (!preferred && isFullHD({width:first.width || 0,height:first.height || 0})))) {
          this.attach(i)
        } else if (final) this.unavailable()
        else this.events.loading()
      }
    }
    this.events.changed()
  }

  choose(index: number, height?: number, manualHD = false) {
    if (!this.streams[index] || this.stopped) return
    this.capture()
    this.manualSource = true
    this.upgrade = undefined
    this.attempted.clear()
    this.lower.clear()
    this.useLower = this.triedLighter = false
    this.rejectedResolution = undefined
    this.rejectedByManifest = false
    if (height === undefined && this.manualHD) this.minimumHD = true
    this.manualHD = manualHD
    this.preferredLanguage = language(this.streams[index])
    this.attach(index,height)
  }

  quality(height?: number | 'hd' | 'best') {
    if (!this.current) return
    if (height === undefined && this.automatic && this.state === 'ready') return
    this.best = height === 'best'
    this.minimumHD = height === 'hd'
    this.manualHD = false
    if (height === 'hd' || height === 'best') {
      const top = orderedSources(this.streams).find(({s}) => language(s) === this.preferredLanguage)
      this.choose(top?.i ?? this.index)
      return
    }
    if (height === undefined) {
      // A running hls.js instance can release its manual lock without
      // throwing away its measured bandwidth, current picture or position.
      if (this.state === 'ready' && this.engine?.enableAuto && this.levels.length > 1) {
        this.height = undefined
        this.useLower = false
        this.lower.clear()
        this.rejectedByManifest = false
        this.rejectedResolution = undefined
        this.attempted.clear()
        this.attempted.add(this.sourceKey(this.current))
        this.engine.enableAuto()
        this.events.changed()
        return
      }
      // Progressive files have no internal bitrate ladder. Prefer a playlist
      // with the same audio, then the highest-ranked matching file.
      const sameAudio = (s: Stream) => language(s) === this.preferredLanguage
      const matching = orderedSources(this.streams).filter(({s}) => sameAudio(s))
      const top = (matching.find(({s}) => s.kind !== 'file') ?? matching[0])?.i ?? -1
      const index = this.levels.length > 1 || top < 0 ? this.index : top
      // DASH needs to rebuild its filtered representation list. Seed that
      // restart from the same source's measured rate, including safety margin.
      if (index === this.index) this.dashStartKbps = this.engine?.safeThroughputKbps?.()
      this.choose(index)
      return
    }
    const target = this.qualities.find(q => q.height === height)
    if (target) this.choose(target.source,height,isFullHD(target))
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
  private unavailable() {
    this.state = 'failed'
    this.events.failed()
  }
  private tryAnother() {
    const matching = orderedSources(this.streams).filter(({s}) => language(s) === this.preferredLanguage)
    const available = () => matching.filter(({s}) => !this.attempted.has(this.sourceKey(s)))
    const lower = () => available().filter(({s}) => this.lower.has(s.key))
      .sort((a,b) => pixels(this.lower.get(b.s.key)!) - pixels(this.lower.get(a.s.key)!))
    let next = (this.useLower ? lower() : available())[0]
    if (!next && this.complete && this.best && !this.useLower && this.lower.size) {
      // Only replay a measured lower rendition after all same-language HD
      // alternatives have failed. Keep explicit 1080p minimum strict.
      this.useLower = true
      this.rejectedByManifest = false
      this.rejectedResolution = undefined
      next = lower()[0]
    }
    if (next) {
      if (this.current !== next.s) this.events.notice('Trying ' + next.s.server)
      this.attach(next.i,this.height)
    } else if (this.complete) this.unavailable()
    else this.events.loading()
  }
  private sourceKey(s: Stream) {
    return JSON.stringify([s.key,s.play_url,this.requiresHD ? s.hd_play_url : null,this.useLower])
  }
  private recordLower(size: Dimensions) {
    if (!this.best || this.useLower || !size.height || isFullHD(size)) return
    const previous = this.lower.get(this.current.key)
    if (!previous || pixels(size) > pixels(previous)) this.lower.set(this.current.key,size)
  }
  // A slow high-bitrate encode can stall repeatedly without ever timing out.
  // Try one lighter HD copy in the same language. Leave the original available
  // for rollback if the alternative fails its own decoded resolution check.
  private tryLighterHD(availableBps: number) {
    if (this.triedLighter || !(this.minimumHD || (this.best && !this.useLower)) || this.state !== 'ready' ||
        this.video.paused || this.video.seeking) return
    const best = this.streams.filter(s => s.bandwidth && s.bandwidth <= availableBps * .82 &&
      language(s) === language(this.current) && !this.attempted.has(this.sourceKey(s)) &&
      isFullHD({width:s.width || 0,height:s.height || 0}))
      .sort((a,b) => b.bandwidth! - a.bandwidth!)[0]
    if (!best) return
    this.triedLighter = true
    this.capture()
    this.attempted.delete(this.sourceKey(this.current))
    this.events.notice('Trying a lower bitrate on ' + best.server)
    this.attach(this.streams.indexOf(best))
  }
  private detach() {
    clearTimeout(this.timer)
    this.binding?.abort()
    this.binding = undefined
    this.activeDirect = false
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

  private attach(index: number, height?: number, fallback?: {native?: boolean, rendition?: number, skipDash?: string[], plain?: boolean}) {
    this.state = 'loading'
    this.detach()
    this.index = index
    this.preferredLanguage ??= language(this.current)
    if (this.best && !this.useLower && this.complete && !this.attempted.size &&
        this.streams.filter(s => language(s) === this.preferredLanguage).every(s =>
          !!s.height && !eligible(s.width || 0,s.height))) {
      this.useLower = true
      for (const s of this.streams) if (language(s) === this.preferredLanguage && s.height)
        this.lower.set(s.key,{width:s.width || 0,height:s.height})
    }
    this.height = height
    this.unsupported = undefined
    this.actual = undefined
    this.segments = []
    this.levels = []
    this.attempted.add(this.sourceKey(this.current))
    this.binding = new AbortController()
    const {signal} = this.binding
    if (fallback?.plain) this.video = this.events.plainVideo()
    const v = this.video
    v.removeAttribute('crossorigin')
    const source = this.current
    const direct = source.direct_play_url && !this.failedDirect.has(source.direct_play_url)
      ? source.direct_play_url : undefined
    this.activeDirect = !!direct
    let nativeHD = false
    let nativeTracks = source.kind === 'file'
    let wrongAudio = false
    let wrongSize = false
    const skipDash = fallback?.skipDash ?? []
    let nextRendition: number | undefined
    const fail = () => queueMicrotask(() => {
      if (signal.aborted || this.stopped) return
      this.capture()
      // If a browser can't fetch or decode the provider's direct source,
      // try the very same track via its regular route once for this session.
      if (direct && !this.unsupported) {
        this.failedDirect.add(direct)
        this.attach(index,height)
        return
      }
      if (nativeHD && !wrongAudio) {
        this.attach(index,height,{native:false})
        return
      }
      if (this.requiresHD && nextRendition !== undefined) {
        this.attach(index,height,{rendition:nextRendition})
        return
      }
      if (this.requiresHD && wrongSize) {
        const rejected = this.engine?.rejectedDashTrack?.()
        if (rejected !== undefined && !skipDash.includes(rejected)) {
          this.attach(index,height,{skipDash:[...skipDash,rejected]})
          return
        }
      }
      if (this.upgrade) {
        const {index:previous,useLower} = this.upgrade
        this.upgrade = undefined
        this.useLower = useLower
        this.attempted.add(this.sourceKey(this.current))
        this.rejectedResolution = undefined
        this.rejectedByManifest = false
        this.attach(previous)
        return
      }
      this.state = 'resolving'
      this.detach()
      this.tryAnother()
    })
    // Only leave a stall for the regular route, another rendition or an
    // untried source in the same audio language.
    let stalled = 0
    const clearStall = () => { clearTimeout(stalled); stalled = 0 }
    const watchStall = () => {
      if (stalled) return
      const at = v.currentTime
      stalled = window.setTimeout(() => {
        stalled = 0
        if (signal.aborted || v.ended || v.readyState >= 3 ||
            (this.state === 'ready' ? v.paused : !this.playWhenReady)) return
        if (Math.abs(v.currentTime - at) < .1 && (direct || (this.requiresHD && nextRendition !== undefined) ||
            this.streams.some(s => !this.attempted.has(this.sourceKey(s)) && language(s) === this.preferredLanguage))) fail()
        else watchStall()
      },direct && this.state === 'loading' ? 5000 : 8000)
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
    v.addEventListener('error',() => {
      if (!v.error) return
      // Some external MP4 hosts permit playback but deny Web Audio. Retry
      // once without CORS, keeping regular audio and the same server.
      if (!direct && v.crossOrigin && source.kind === 'file' && !fallback?.plain &&
          v.readyState === 0 && v.error.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
        this.attach(index,height,{plain:true})
      } else fail()
    },{signal})
    type NativeTrack = {language:string,label:string,enabled:boolean}
    const selectNativeAudio = () => {
      if (!nativeTracks || wrongAudio || signal.aborted) return
      const list = (v as HTMLVideoElement & {audioTracks?:ArrayLike<NativeTrack>}).audioTracks
      if (!list?.length) return
      const tracks = Array.from(list)
      const code = (track: NativeTrack) => trackCode(track.language,track.label)
      if (!this.confirmAudio(tracks.map(code),tracks.find(t => t.enabled)?.language)) {
        wrongAudio = true
        fail()
        return
      }
      const chosen = tracks.find(t => code(t) === this.current.language_code)
      if (chosen) for (const track of tracks) track.enabled = track === chosen
    }
    v.addEventListener('loadedmetadata',selectNativeAudio,{signal})
    let decoded: Dimensions | undefined
    let frame: number | undefined
    const verify = () => {
      if (signal.aborted || this.stopped || wrongAudio || v.readyState < 1) return
      const resolution = decoded ?? {width:v.videoWidth,height:v.videoHeight}
      const noImprovement = this.upgrade && (pixels(resolution) < pixels(this.upgrade.size) ||
        !this.upgrade.richer && pixels(resolution) === pixels(this.upgrade.size))
      if (noImprovement || (this.requiresHD && (!resolution.width || !resolution.height || !isFullHD(resolution)))) {
        if (resolution.width && resolution.height) {
          this.recordLower(resolution)
          this.rejectedResolution = resolution
          wrongSize = true
        }
        if (v.readyState >= 2 || (resolution.width && resolution.height)) {
          this.rejectedByManifest = true
          fail()
        }
        return
      }
      if (resolution.width && resolution.height &&
          (this.actual?.width !== resolution.width || this.actual.height !== resolution.height)) {
        this.actual = resolution
        this.events.changed()
      }
      if (this.state !== 'loading' || v.readyState < 2) return
      const end = Number.isFinite(v.duration) ? v.duration : Infinity
      if (this.at > 0 && this.at < end - .2 && Math.abs(v.currentTime - this.at) > .05) v.currentTime = this.at
      v.playbackRate = v.defaultPlaybackRate
      this.state = 'ready'
      this.upgrade = undefined
      clearTimeout(this.timer)
      this.events.ready(this.playWhenReady)
    }
    // The intrinsic display size can include a pixel-aspect-ratio adjustment.
    // Sample the actual media pixels on initial decode and resolution changes,
    // without a per-frame loop or waiting indefinitely for a background tab.
    const sample = () => {
      if (!v.requestVideoFrameCallback || frame !== undefined) return
      frame = v.requestVideoFrameCallback((_,{width,height}) => {
        frame = undefined
        if (signal.aborted || !width || !height) return
        decoded = {width,height}
        verify()
      })
    }
    signal.addEventListener('abort',() => {
      if (frame !== undefined) v.cancelVideoFrameCallback(frame)
    },{once:true})
    v.addEventListener('resize',() => { decoded = undefined; sample(); verify() },{signal})
    v.addEventListener('loadedmetadata',sample,{signal})
    for (const event of ['loadedmetadata','loadeddata','canplay']) v.addEventListener(event,verify,{signal})
    const { kind } = source
    const play_url = direct ?? source.play_url
    if (kind === 'file') {
      if (!fallback?.plain && typeof AudioContext === 'function') v.crossOrigin = 'anonymous'
      v.src = play_url
    } else if (kind === 'dash') void this.dash(play_url,signal,fail,skipDash).catch(fail)
    else void this.hls(play_url,signal,fail,() => {
      if (!fallback?.plain) {
        this.attach(index,height,{...fallback,plain:true})
        return
      }
      nativeTracks = true
      nativeHD = Boolean(!direct && fallback?.native !== false && this.requiresHD && source.hd_play_url && source.hd_play_url !== play_url)
      v.src = nativeHD ? source.hd_play_url! : play_url
    },fallback?.rendition ?? 0,next => { nextRendition = next }).catch(fail)
  }

  // Manifest tags are stronger evidence than a provider's summary. A
  // conflicting track may be offered explicitly, never played as the original.
  private confirmAudio(tags: string[], defaultTrack?: string) {
    const codes = [...new Set(tags.filter(Boolean))]
    if (!codes.length) return true
    const current = this.current
    const desired = current.language_code
    const matches = codes.includes(desired)
    // A provider's alternate URL may be out of date. Do not overwrite the
    // original track's language before trying its normal route.
    if (this.activeDirect && desired && !matches) return false
    if (!matches) {
      const preferred = this.pasted ? trackCode(defaultTrack) : this.original
      const code = codes.includes(preferred) ? preferred : codes[0]
      this.streams[this.index] = trackSource(current,code,this.original)
      if (!desired) this.preferredLanguage = code
    }
    for (const code of codes) {
      if (!this.streams.some(s => s.play_url === current.play_url && s.language_code === code))
        this.streams.push(trackSource(current,code,this.original))
    }
    this.events.changed()
    return matches || !desired
  }

  private variants(levels: Dimensions[]) {
    this.levels = levels.filter(l => l.height > 0 && Number.isFinite(l.height))
    this.events.changed()
  }

  private async hls(url: string, signal: AbortSignal, fail: () => void, native: () => void,
    rendition: number, fallback: (next: number) => void) {
    const {default:Hls} = await hlsModule()
    if (signal.aborted) return
    if (!Hls.isSupported()) {
      if (this.video.canPlayType('application/vnd.apple.mpegurl')) native()
      else { this.unsupported = 'HLS'; fail() }
      return
    }
    const wanted = this.current.language_code
    const hls = new Hls({
      audioPreference:wanted ? {lang:wanted} : undefined,
      autoStartLoad:false, startPosition:this.at || -1, startLevel:0, testBandwidth:false,
      // React to a drop promptly and require some headroom before climbing.
      // Auto still considers 1080p on phones and small windows.
      capLevelToPlayerSize:false, abrEwmaFastVoD:1.5, abrEwmaSlowVoD:3,
      abrBandWidthFactor:.9, abrBandWidthUpFactor:.8, maxStarvationDelay:1,
      backBufferLength:30, maxBufferLength:30, maxMaxBufferLength:45, maxBufferSize:24 * 1024 * 1024,
      enableWebVTT:false, enableIMSC1:false, enableCEA708Captions:false,
      renderTextTracksNatively:false,
    })
    let samples = 0
    const rates = new Map<number,number>()
    const select = bitrateSelector(rates)
    this.engine = {
      destroy: () => hls.destroy(),
      safeThroughputKbps: () => samples >= 2 ? hls.bandwidthEstimate * .8 / 1000 : 0,
      enableAuto: () => {
        hls.startLevel = -1
        // Preserve good buffered footage. From a low fixed choice, switch
        // at the next segment so a full low-quality buffer cannot pin Auto.
        if (this.actual && !isFullHD(this.actual)) hls.nextLevel = -1
        else hls.loadLevel = -1
      },
    }
    hls.on(Hls.Events.ERROR,(_,data) => { if (data.fatal) fail() })
    let lastRate = 0, slowRate = 0
    hls.on(Hls.Events.FRAG_BUFFERED,(_, {frag}) => {
      if (signal.aborted || frag.type !== 'main' || frag.sn === 'initSegment') return
      const {loaded,loading,retry} = frag.stats
      this.segment(frag.start,frag.duration,loaded)
      const elapsed = loading.end - loading.start
      const rate = !retry && elapsed >= 80 && loaded >= 32768 ? 8000 * loaded / elapsed : 0
      if (rate) samples++
      if (this.best && frag.level === hls.loadLevel) {
        const next = select(frag.level,rate,this.video.playbackRate)
        if (next !== undefined) {
          hls.loadLevel = next
          slowRate = 0
          return
        }
      }
      if ((this.minimumHD || (this.best && !this.useLower)) && !this.triedLighter && !this.upgrade) {
        const speed = this.video.playbackRate || 1
        const slow = rate && elapsed * speed > frag.duration * 1100 ? rate / speed : 0
        if (slow && slowRate) {
          const budget = Math.min(slow,slowRate)
          queueMicrotask(() => { if (!signal.aborted) this.tryLighterHD(budget) })
        }
        slowRate = slow
      }
      if (!this.automatic) return
      const level = hls.levels[frag.level]
      const hd = hls.levels.find(isFullHD)
      if (!level || !hd || isFullHD(level)) {
        lastRate = 0
        hls.config.maxMaxBufferLength = 45
        return
      }
      // Avoid banking a long queue of SD video when the connection recovers.
      // Tiny downloads barely affect the time-weighted estimate. Two complete
      // transfers with headroom can refresh it, leaving selection to hls.js.
      hls.config.maxMaxBufferLength = Math.max(8,frag.duration * 2)
      const sustained = Math.min(rate,lastRate)
      if (sustained > hd.bitrate * Math.max(1,this.video.playbackRate) * 1.3) {
        if (hls.bandwidthEstimate < sustained) hls.bandwidthEstimate = sustained
        // Let the engine choose a safe segment boundary, keeping the playhead.
        const next = hls.levels[hls.nextAutoLevel]
        if (next && isFullHD(next)) {
          lastRate = 0
          hls.nextLevel = -1
          return
        }
      }
      lastRate = rate
    })
    hls.on(Hls.Events.AUDIO_TRACK_SWITCHED,(_,data) => {
      if (signal.aborted) return
      const active = hls.audioTracks[data.id]
      const code = trackCode(active?.lang,active?.name)
      if (code && this.current.language_code && code !== this.current.language_code) fail()
    })
    hls.on(Hls.Events.MANIFEST_PARSED,() => {
      if (signal.aborted) return
      const audio = hls.allAudioTracks
      const code = (t: typeof audio[number]) => trackCode(t.lang,t.name)
      const primary = audio.find(t => t.default)
      if (!this.confirmAudio(audio.map(code),primary && code(primary))) { fail(); return }
      const matches = audio.filter(t => code(t) === this.current.language_code)
      const choices = hls.levels.map((level,index) => ({level,index}))
        .filter(({level}) => !matches.length || !level.audioGroupIds?.length ||
          matches.some(t => level.audioGroupIds!.includes(t.groupId)))
      this.variants(choices.map(({level}) => level))
      const eligibleChoices = choices.filter(({level}) =>
        !this.requiresHD || eligible(level.width,level.height))
        .sort((a,b) => Number(b.level.height === this.height) - Number(a.level.height === this.height) ||
          (this.best ? pixels(b.level) - pixels(a.level) : 0) ||
          Number(!isFullHD(a.level)) - Number(!isFullHD(b.level)) || b.level.bitrate - a.level.bitrate)
      const level = this.requiresHD || this.best ? eligibleChoices[rendition] :
        this.height ? choices.find(({level}) => level.height === this.height) : undefined
      if (this.best) for (const {level:variant} of choices) this.recordLower(variant)
      if (!choices.length || ((this.requiresHD || this.best) && !level)) {
        this.rejectedByManifest = true
        fail()
        return
      }
      if (this.requiresHD && eligibleChoices[rendition + 1]) fallback(rendition + 1)
      rates.clear()
      if (level && this.best) for (const item of eligibleChoices.slice(rendition)) {
        const l = item.level
        if (l.width === level.level.width && l.height === level.level.height &&
            l.videoCodec === level.level.videoCodec && l.bitrate > 0) rates.set(item.index,l.bitrate)
      }
      if (level) hls.startLevel = hls.loadLevel = level.index
      else hls.loadLevel = -1
      const track = matches.find(t => level?.level.audioGroupIds?.includes(t.groupId)) ?? matches[0]
      if (track) hls.setAudioOption({lang:track.lang,name:track.name})
      hls.startLoad(this.at || -1)
    })
    hls.on(Hls.Events.MEDIA_ATTACHED,() => { if (!signal.aborted) hls.loadSource(url) })
    hls.attachMedia(this.video)
  }

  private async dash(url: string, signal: AbortSignal, fail: () => void, skipped: string[]) {
    // The bundled dash.js player can throw again during teardown if it
    // never initialized. Check all three MSE implementations before creating it.
    if (!['MediaSource','ManagedMediaSource','WebKitMediaSource'].some(key => typeof Reflect.get(window,key) === 'function')) {
      this.unsupported = 'DASH'
      fail()
      return
    }
    const {MediaPlayer} = await dashModule()
    if (signal.aborted) return
    const dash = MediaPlayer().create()
    const wanted = this.current.language_code
    const code = (t: import('dashjs').MediaInfo) => trackCode(t.lang,t.labels?.[0]?.text)
    if (wanted) dash.setCustomInitialTrackSelectionFunction(tracks => {
      if (tracks[0]?.type !== 'audio') return tracks
      const matching = tracks.filter(track => code(track) === wanted)
      return matching.length ? matching : tracks
    })
    const advertised: Dimensions[] = []
    let acceptedVideo = false
    if (this.requiresHD || this.height) dash.registerCustomCapabilitiesFilter(rep => {
      // DASH uses raw manifest representations here. Audio may have no dimensions.
      if (!rep.width && !rep.height) return true
      if (skipped.includes(String(rep.id))) return false
      advertised.push({width:rep.width,height:rep.height})
      this.recordLower({width:rep.width,height:rep.height})
      const accepted = this.requiresHD ? eligible(rep.width,rep.height) : !rep.height || rep.height === this.height
      acceptedVideo ||= accepted
      return accepted
    })
    const seed = this.dashStartKbps
    this.dashStartKbps = undefined
    let selectedVideo: string | undefined
    const rates = new Map<string,number>()
    const select = bitrateSelector(rates)
    this.engine = {
      destroy: () => dash.destroy(),
      safeThroughputKbps: () => dash.getSafeAverageThroughput('video'),
      rejectedDashTrack: () => selectedVideo !== undefined && dash.getRepresentationsByType('video').length > 1
        ? selectedVideo : undefined,
    }
    dash.updateSettings({ streaming:{
      text:{defaultEnabled:false},
      lastMediaSettingsCachingInfo:{enabled:false},
      saveLastMediaSettingsForCurrentStreamingSession:false,
      abr:{
        // dash.js requests its first segment before STREAM_INITIALIZED.
        // Start Best at the top of the eligible ladder, even on a cold cache.
        initialBitrate:{video:this.best ? Number.MAX_SAFE_INTEGER : this.manualHD ? -1 :
          seed && Number.isFinite(seed) && seed > 0 ? seed : 1000},
        limitBitrateByPortal:false,
        autoSwitchBitrate:{video:true},
        throughput:{averageCalculationMode:'throughputCalculationModeDateWeightedHarmonicMean',
          sampleSettings:{vod:3,enableSampleSizeAdjustment:false},ewma:{},bandwidthSafetyFactor:.83},
        rules:{throughputRule:{active:true},bolaRule:{active:true},
          insufficientBufferRule:{active:true},abandonRequestsRule:{active:true}},
      },
      buffer:{initialBufferLevel:1.5,fastSwitchEnabled:true,bufferTimeDefault:8,
        bufferTimeAtTopQuality:30,bufferTimeAtTopQualityLongForm:45},
    }, debug:{logLevel:0} })
    dash.on(MediaPlayer.events.ERROR,() => {
      if (this.requiresHD && advertised.length && !acceptedVideo) this.rejectedByManifest = true
      fail()
    })
    // The decoder can reject the initialization segment before STREAM_INITIALIZED.
    // Identify the first downloaded track, then follow actual rendered switches.
    dash.on(MediaPlayer.events.FRAGMENT_LOADING_COMPLETED,({request}) => {
      if (signal.aborted || request?.mediaType !== 'video') return
      // dash.js 5.3 reports endDate in the loader but its exported type
      // still calls it requestEndDate. Support both forms.
      const media = request as typeof request & {representation?:{id:string},endDate?:Date}
      const id = media.representation?.id ?? media.representationId
      if (id != null && selectedVideo === undefined) selectedVideo = String(id)
      if (request.type !== 'MediaSegment') return
      const bytes = request.bytesLoaded || request.bytesTotal
      this.segment(request.startTime,request.duration,bytes)
      const end = media.endDate ?? request.requestEndDate
      if (this.best && id != null && end && request.startDate) {
        const ms = +end - +request.startDate
        const next = select(String(id),ms >= 80 && bytes >= 32768 ? bytes * 8000 / ms : 0,this.video.playbackRate)
        if (next !== undefined) dash.setRepresentationForTypeById('video',next,false)
      }
    })
    dash.on(MediaPlayer.events.QUALITY_CHANGE_RENDERED,({mediaType,newRepresentation}) => {
      if (mediaType === 'video' && newRepresentation) selectedVideo = String(newRepresentation.id)
    })
    dash.on(MediaPlayer.events.STREAM_INITIALIZED,() => {
      if (signal.aborted) return
      const audio = dash.getTracksFor('audio')
      const current = dash.getCurrentTrackFor('audio')
      if (!this.confirmAudio(audio.map(code),current ? code(current) : undefined)) { fail(); return }
      const chosen = audio.find(t => code(t) === this.current.language_code)
      if (chosen && (!current || code(current) !== this.current.language_code)) dash.setCurrentTrack(chosen,true)
      const representations = dash.getRepresentationsByType('video')
      this.variants([...advertised,...representations])
      if (this.requiresHD && !representations.length) {
        this.rejectedByManifest = true
        fail()
      } else if (this.manualHD || this.best) {
        const selected = representations.filter(rep => this.best || rep.height === this.height)
          .sort((a,b) => pixels(b) - pixels(a) || b.bandwidth - a.bandwidth)[0]
        if (selected) {
          // The initial request can precede our selection. Reject the active
          // representation if its decoded dimensions contradict the manifest.
          selectedVideo = String(selected.id)
          rates.clear()
          if (this.best) for (const rep of representations) {
            if (rep.width === selected.width && rep.height === selected.height &&
                rep.codecs === selected.codecs && rep.bandwidth > 0) rates.set(String(rep.id),rep.bandwidth)
          }
          dash.updateSettings({streaming:{abr:{autoSwitchBitrate:{video:false}}}})
          dash.setRepresentationForTypeById('video',selected.id,true)
        }
      }
    })
    dash.initialize(this.video,undefined,false)
    if (wanted) dash.setInitialMediaSettingsFor('audio',{lang:wanted})
    dash.attachSource(url,this.at)
  }
}
