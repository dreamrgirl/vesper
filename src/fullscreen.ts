import type { Cue } from './captions.ts'

type WebKitVideo = HTMLVideoElement & {
  webkitEnterFullscreen?(): void
  webkitExitFullscreen?(): void
  webkitPresentationMode?: string
  webkitSetPresentationMode?(mode: 'fullscreen' | 'inline'): void
}
const doc = document as Document & {
  webkitFullscreenEnabled?: boolean
  webkitFullscreenElement?: Element
  webkitExitFullscreen?(): void
}
type FullscreenTarget = HTMLElement & { webkitRequestFullscreen?(): void }
const pageElement = () => doc.fullscreenElement ?? doc.webkitFullscreenElement
const phone = () => matchMedia('(pointer: coarse)').matches && Math.min(innerHeight,innerWidth) <= 600

// Page fullscreen keeps the dialog, menus and captions together. Some versions
// of Safari can present only the video itself, using the system media player.
export class BrowserFullscreen {
  private video!: WebKitVideo
  private ownsPage = false
  private disposed = false
  private rotation?: Promise<void>
  private nativeTrack?: TextTrack
  private mirrored?: Cue[]
  private offset = 0
  private showing = false
  private trackFailed = false
  native = false
  inline = false

  constructor(
    private readonly stage: FullscreenTarget,
    private readonly changed: () => void,
    private readonly notice: (message: string) => void,
  ) {}

  private get canEnterPage() {
    return (doc.fullscreenEnabled && !!this.stage.requestFullscreen) ||
      (doc.webkitFullscreenEnabled && !!this.stage.webkitRequestFullscreen)
  }
  get active() { return !!pageElement() || this.native || this.inline }
  get available() {
    return !!(this.canEnterPage || this.video.webkitEnterFullscreen || this.video.webkitSetPresentationMode || phone() || this.active)
  }

  bind(video: HTMLVideoElement, signal: AbortSignal) {
    this.video = video
    const pageChanged = () => {
      if (pageElement() !== this.stage) {
        this.ownsPage = false
        this.unlock()
      } else if (this.ownsPage) this.landscape()
      this.changed()
    }
    doc.addEventListener('fullscreenchange',pageChanged,{signal})
    doc.addEventListener('webkitfullscreenchange',pageChanged,{signal})
    video.addEventListener('webkitbeginfullscreen',() => this.setNative(true),{signal})
    video.addEventListener('webkitendfullscreen',() => this.setNative(false),{signal})
    video.addEventListener('webkitpresentationmodechanged',() => {
      this.setNative(this.video.webkitPresentationMode === 'fullscreen')
    },{signal})
    signal.addEventListener('abort',() => {
      if (this.native) this.exitVideo()
      this.native = this.showing = this.trackFailed = false
      this.nativeTrack = this.mirrored = undefined
    },{once:true})
  }

  private landscape() {
    if (this.rotation || !phone() || this.video.videoHeight > this.video.videoWidth) return
    const orientation = screen.orientation as ScreenOrientation & { lock?(mode: 'landscape'): Promise<void> }
    if (!orientation?.lock) return
    try {
      const request = this.rotation = orientation.lock('landscape')
      void request.catch(() => {
        if (this.rotation === request) this.rotation = undefined
      })
    } catch { /* Rotation may be disabled by the OS. */ }
  }

  private unlock() {
    if (!this.rotation) return
    this.rotation = undefined
    try { screen.orientation.unlock() } catch { /* The browser may have released it on exit. */ }
  }

  private setNative(value: boolean) {
    if (this.native === value) return
    this.native = value
    if (!value) this.hideTrack()
    this.changed()
  }

  private hideTrack() {
    if (this.nativeTrack) this.nativeTrack.mode = 'disabled'
    this.showing = false
  }

  // HTML overlays aren't visible in video-only fullscreen. Mirror the selected
  // cues once, including the user's sync adjustment, and reuse the track.
  captions(cues: Cue[], delay: number, enabled: boolean) {
    if (!this.native || this.trackFailed || !window.VTTCue || !this.video.addTextTrack) return
    if (!enabled) {
      if (this.showing) this.hideTrack()
      return
    }
    // Respect changes made using the system player's own subtitle selector.
    if (this.showing && this.mirrored === cues && this.offset === delay) return
    try { this.showTrack(cues,delay) }
    catch {
      // Some webviews can present video but reject programmatic text tracks.
      // Do not lose the fullscreen gesture or retry on every timeupdate.
      this.trackFailed = true
      this.notice('These subtitles are only available in the web player.')
    }
  }

  private showTrack(cues: Cue[], delay: number) {
    const track = this.nativeTrack ??= this.video.addTextTrack('subtitles','Vesper')
    if (this.mirrored !== cues || this.offset !== delay) {
      track.mode = 'hidden'
      const old = track.cues
      while (old?.length) track.removeCue(old[old.length-1])
      for (const {start,end,text} of cues) {
        if (end + delay <= 0 || !Number.isFinite(end)) continue
        const plain = text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
        track.addCue(new VTTCue(Math.max(0,start + delay),end + delay,plain))
      }
      this.mirrored = cues
      this.offset = delay
    }
    track.mode = 'showing'
    this.showing = true
  }

  private exitVideo() {
    try {
      if (this.video.webkitExitFullscreen) this.video.webkitExitFullscreen()
      else this.video.webkitSetPresentationMode?.('inline')
    } catch { /* The system player may already have closed. */ }
  }

  private async exitPage() {
    if (doc.fullscreenElement) await doc.exitFullscreen()
    else doc.webkitExitFullscreen?.()
  }

  get standalone() {
    return !!Reflect.get(navigator,'standalone') || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches
  }

  // Must run directly from the user's tap. Native fullscreen owns the
  // entire display, so arbitrary page overlays cannot follow the video.
  enterVideo() {
    const v = this.video
    if (!v.readyState) { this.notice('Wait for the video to load, then tap full screen.'); return }
    try {
      this.setNative(true)
      if (v.webkitEnterFullscreen) v.webkitEnterFullscreen()
      else v.webkitSetPresentationMode!('fullscreen')
    } catch {
      this.setNative(false)
      this.notice('Video full screen is unavailable for this source.')
    }
  }

  enterLandscape() {
    this.inline = true
    this.changed()
    if (!this.standalone) this.notice('Landscape view · Browser controls may stay visible')
  }

  async toggle(keepControls = false) {
    if (this.inline) {
      this.inline = false
      this.changed()
      return
    }
    if (this.native) { this.exitVideo(); this.setNative(false); return }
    if (pageElement()) {
      try { await this.exitPage() }
      catch { if (!this.disposed) this.notice('Use the browser controls to exit full screen.') }
      return
    }
    if (this.canEnterPage) {
      this.ownsPage = true
      try {
        // A dialog cannot itself enter fullscreen. Fullscreening the document
        // can put the catalogue above the dialog on Android Chrome.
        if (doc.fullscreenEnabled && this.stage.requestFullscreen) await this.stage.requestFullscreen({navigationUI:'hide'})
        else this.stage.webkitRequestFullscreen!()
        if (this.disposed && pageElement() === this.stage) await this.exitPage()
        return
      } catch { this.ownsPage = false }
    }
    if (this.disposed) return
    const v = this.video
    if (v.webkitEnterFullscreen || v.webkitSetPresentationMode) {
      if (keepControls && this.standalone) return this.enterLandscape()
      if (keepControls) return 'choose'
      return this.enterVideo()
    }
    if (phone()) this.enterLandscape()
    else this.notice('Full screen isn’t available in this window.')
  }

  destroy() {
    this.disposed = true
    this.unlock()
    if (this.ownsPage && pageElement() === this.stage) void this.exitPage().catch(() => {})
  }
}
