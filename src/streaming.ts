import { dashModule, hlsModule } from './assets.ts'
import type { Stream } from './api.ts'
import { isFullHD, type Dimensions } from './quality.ts'

interface Events {
  loading(): void
  ready(play: boolean): void
  changed(): void
  failed(): void
  notice(text: string): void
}

export type Quality = Dimensions & {source: number, language?: string, advertised?: boolean}
const language = (s: Stream) => (s.language_code || s.language).toLowerCase()
export type AudioChoice = {language:string,server:string,provider:string}
export function audioChoice(s: Stream): AudioChoice {
  return {language:language(s),server:s.server,provider:s.providerName}
}

// Prefer a representation of the current stream. If a different server is
// required, keep the current language when possible and label language changes.
export function qualityChoices(streams: Stream[], index: number, levels: Dimensions[]) {
  const options = new Map<number,Quality>()
  const current = streams[index]
  if (!current) return []
  for (const level of levels) if (level.height > 0) options.set(level.height,{...level,source:index})
  const order = [index, ...streams.map((_,i) => i).filter(i => i !== index)
    .sort((a,b) => Number(language(streams[b]) === language(current)) - Number(language(streams[a]) === language(current)))]
  for (const source of order) {
    const stream = streams[source]
    const height = stream.height
    if (!height || options.has(height) || (source === index && levels.length)) continue
    options.set(height,{height,width:stream.width || 0,source,advertised:true,language:language(stream) === language(current) ? undefined : stream.language})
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
  minimumHD = true
  actual?: Dimensions
  rejectedResolution?: Dimensions
  levels: Dimensions[] = []
  private engine?: Adaptive
  private dashStartKbps?: number
  private binding?: AbortController
  private attempted = new Set<string>()
  private complete = false
  private rejectedByManifest = false
  private preferredLanguage?: string
  private triedLighter = false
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
  get automatic() { return !this.minimumHD && !this.height }
  private get requiresHD() { return this.minimumHD || this.manualHD }
  private manualHD = false
  get hdUnavailable() { return this.requiresHD && (this.rejectedByManifest || Boolean(this.rejectedResolution)) }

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
      if (i >= 0) {
        this.preferredLanguage = language(this.streams[i])
        this.attach(i)
      }
      else this.tryAnother()
    }
    this.events.changed()
  }

  choose(index: number, height?: number, manualHD = false) {
    if (!this.streams[index] || this.stopped) return
    this.capture()
    this.attempted.clear()
    this.rejectedResolution = undefined
    this.rejectedByManifest = false
    if (height === undefined && this.manualHD) this.minimumHD = true
    this.manualHD = manualHD
    this.preferredLanguage = language(this.streams[index])
    this.attach(index,height)
  }

  quality(height?: number | 'hd') {
    if (!this.current) return
    if (height === undefined && this.automatic && this.state === 'ready') return
    this.minimumHD = height === 'hd'
    this.manualHD = false
    if (height === 'hd') {
      this.choose(this.index)
      return
    }
    if (height === undefined) {
      // A running hls.js instance can release its manual lock without
      // throwing away its measured bandwidth, current picture or position.
      if (this.state === 'ready' && this.engine?.enableAuto && this.levels.length > 1) {
        this.height = undefined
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
      let top = this.streams.findIndex(s => sameAudio(s) && s.kind !== 'file')
      if (top < 0) top = this.streams.findIndex(sameAudio)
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
  private tryAnother() {
    const available = (s: Stream) => !this.attempted.has(this.sourceKey(s))
    let index = this.streams.findIndex(s => available(s) && language(s) === this.preferredLanguage)
    if (index < 0) index = this.streams.findIndex(available)
    if (index !== -1) {
      if (this.attempted.size) this.events.notice('Trying ' + this.streams[index].server)
      this.attach(index,this.height)
    } else if (this.complete) {
      this.state = 'failed'
      this.events.failed()
    } else this.events.loading()
  }
  private sourceKey(s: Stream) {
    return JSON.stringify([s.key,s.play_url,this.requiresHD ? s.hd_play_url : null])
  }
  // A slow high-bitrate encode can stall repeatedly without ever timing out.
  // Try one lighter HD copy in the same language. Leave the original available
  // for rollback if the alternative fails its own decoded resolution check.
  private tryLighterHD(availableBps: number) {
    if (this.triedLighter || !this.minimumHD || this.state !== 'ready' ||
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

  private attach(index: number, height?: number, fallback?: {native?: boolean, rendition?: number, skipDash?: string[]}) {
    this.state = 'loading'
    this.detach()
    this.index = index
    this.preferredLanguage ??= language(this.current)
    this.height = height
    this.actual = undefined
    this.levels = []
    this.attempted.add(this.sourceKey(this.current))
    this.binding = new AbortController()
    const {signal} = this.binding
    const v = this.video
    const source = this.current
    let nativeHD = false
    let wrongSize = false
    const skipDash = fallback?.skipDash ?? []
    let nextRendition: number | undefined
    const fail = () => queueMicrotask(() => {
      if (signal.aborted || this.stopped) return
      this.capture()
      if (nativeHD) {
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
      this.state = 'resolving'
      this.detach()
      this.tryAnother()
    })
    // Only leave a stalled source for an alternate rendition or an untried
    // copy in the same audio language.
    let stalled = 0
    const clearStall = () => { clearTimeout(stalled); stalled = 0 }
    const watchStall = () => {
      if (stalled) return
      const at = v.currentTime
      stalled = window.setTimeout(() => {
        stalled = 0
        if (signal.aborted || v.ended || v.readyState >= 3 ||
            (this.state === 'ready' ? v.paused : !this.playWhenReady)) return
        if (Math.abs(v.currentTime - at) < .1 && ((this.requiresHD && nextRendition !== undefined) ||
            this.streams.some(s => !this.attempted.has(this.sourceKey(s)) && language(s) === this.preferredLanguage))) fail()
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
    let decoded: Dimensions | undefined
    let frame: number | undefined
    const verify = () => {
      if (signal.aborted || this.stopped || v.readyState < 1) return
      const resolution = decoded ?? {width:v.videoWidth,height:v.videoHeight}
      if (this.requiresHD && (!resolution.width || !resolution.height || !isFullHD(resolution))) {
        if (resolution.width && resolution.height) {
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
    const { kind, play_url } = source
    if (kind === 'file') v.src = play_url
    else if (kind === 'dash') void this.dash(play_url,signal,fail,skipDash).catch(fail)
    else void this.hls(play_url,signal,fail,() => {
      nativeHD = Boolean(fallback?.native !== false && this.requiresHD && source.hd_play_url && source.hd_play_url !== play_url)
      v.src = nativeHD ? source.hd_play_url! : play_url
    },fallback?.rendition ?? 0,next => { nextRendition = next }).catch(fail)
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
      else fail()
      return
    }
    const hls = new Hls({
      autoStartLoad:false, startPosition:this.at || -1, startLevel:0, testBandwidth:false,
      // React to a drop promptly and require some headroom before climbing.
      // Auto still considers 1080p on phones and small windows.
      capLevelToPlayerSize:false, abrEwmaFastVoD:1.5, abrEwmaSlowVoD:3,
      abrBandWidthFactor:.9, abrBandWidthUpFactor:.8, maxStarvationDelay:1,
      backBufferLength:30, maxBufferLength:30, maxMaxBufferLength:45, maxBufferSize:24 * 1024 * 1024,
      enableWebVTT:false, enableIMSC1:false, enableCEA708Captions:false,
      renderTextTracksNatively:false,
    })
    this.engine = {
      destroy: () => hls.destroy(),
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
      const elapsed = loading.end - loading.start
      const rate = !retry && elapsed >= 80 && loaded >= 32768 ? 8000 * loaded / elapsed : 0
      if (this.minimumHD && !this.triedLighter) {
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
    hls.on(Hls.Events.MANIFEST_PARSED,() => {
      if (signal.aborted) return
      this.variants(hls.levels)
      const choices = hls.levels.map((level,index) => ({level,index}))
      const eligibleChoices = this.requiresHD ? choices.filter(({level}) => eligible(level.width,level.height))
        .sort((a,b) => Number(b.level.height === this.height) - Number(a.level.height === this.height) ||
          Number(!isFullHD(a.level)) - Number(!isFullHD(b.level)) || a.level.bitrate - b.level.bitrate) : []
      const level = this.requiresHD ? eligibleChoices[rendition] :
        this.height ? choices.find(({level}) => level.height === this.height) : undefined
      if (this.requiresHD && !level) {
        this.rejectedByManifest = true
        fail()
        return
      }
      if (eligibleChoices[rendition + 1]) fallback(rendition + 1)
      if (level) hls.startLevel = hls.loadLevel = level.index
      else hls.loadLevel = -1
      hls.startLoad(this.at || -1)
    })
    hls.on(Hls.Events.MEDIA_ATTACHED,() => { if (!signal.aborted) hls.loadSource(url) })
    hls.attachMedia(this.video)
  }

  private async dash(url: string, signal: AbortSignal, fail: () => void, skipped: string[]) {
    const {MediaPlayer} = await dashModule()
    if (signal.aborted) return
    const dash = MediaPlayer().create()
    const advertised: Dimensions[] = []
    let acceptedVideo = false
    if (this.requiresHD || this.height) dash.registerCustomCapabilitiesFilter(rep => {
      // DASH uses raw manifest representations here. Audio may have no dimensions.
      if (!rep.width && !rep.height) return true
      if (skipped.includes(String(rep.id))) return false
      advertised.push({width:rep.width,height:rep.height})
      const accepted = this.requiresHD ? eligible(rep.width,rep.height) : !rep.height || rep.height === this.height
      acceptedVideo ||= accepted
      return accepted
    })
    const seed = this.dashStartKbps
    this.dashStartKbps = undefined
    let selectedVideo: string | undefined
    this.engine = {
      destroy: () => dash.destroy(),
      safeThroughputKbps: () => dash.getSafeAverageThroughput('video'),
      rejectedDashTrack: () => selectedVideo !== undefined && dash.getRepresentationsByType('video').length > 1
        ? selectedVideo : undefined,
    }
    dash.updateSettings({ streaming:{
      text:{defaultEnabled:false},
      abr:{
        initialBitrate:{video:this.manualHD ? -1 : seed && Number.isFinite(seed) && seed > 0 ? seed : 1000},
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
      if (request?.mediaType !== 'video' || selectedVideo !== undefined) return
      const media = request as typeof request & {representation?:{id:string}}
      const id = media.representation?.id ?? media.representationId
      if (id != null) selectedVideo = String(id)
    })
    dash.on(MediaPlayer.events.QUALITY_CHANGE_RENDERED,({mediaType,newRepresentation}) => {
      if (mediaType === 'video' && newRepresentation) selectedVideo = String(newRepresentation.id)
    })
    dash.on(MediaPlayer.events.STREAM_INITIALIZED,() => {
      if (signal.aborted) return
      const representations = dash.getRepresentationsByType('video')
      this.variants([...advertised,...representations])
      if (this.requiresHD && !representations.length) {
        this.rejectedByManifest = true
        fail()
      } else if (this.manualHD) {
        const selected = representations.find(rep => rep.height === this.height)
        if (selected) {
          dash.updateSettings({streaming:{abr:{autoSwitchBitrate:{video:false}}}})
          dash.setRepresentationForTypeById('video',selected.id,true)
        }
      }
    })
    dash.initialize(this.video,url,false,this.at)
  }
}
