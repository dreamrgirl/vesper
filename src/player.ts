import * as api from './api.ts'
import { SoundBoost, boostMode, boosting, type Boost } from './sound.ts'
import { StreamingSession } from './streaming.ts'
import { audioChoice, type AudioChoice } from './audio.ts'
import { resolutionLabel } from './quality.ts'
import { enhancement, Upscaler } from './upscale.ts'
import { epCode, line, nextEpisode, firstEpisode, sameEpisode, type RemoteTitle, type Episode, type Title } from './catalog.ts'
import { cueFrame, readSubtitles, type Cue } from './captions.ts'
import { audioMenu, soundMenu, effectNames, qualityMenu, segmentLabel, playerTitle, captionMenu, controls, episodeMenu, fullscreenMenu, shortcutMenu, speedMenu, speeds, type Menu } from './controls.ts'
import { icon, type Icon } from './icons.ts'
import { FramePreview } from './frames.ts'
import { BrowserFullscreen } from './fullscreen.ts'
import type { Party, PartyEvent, PartyMedia, Transport } from './party.ts'
import type { partyControls } from './party-ui.ts'
import { positionKey, getPosition, setPosition } from './history.ts'
import { subtitleFiles } from './local.ts'
import type { Activity } from './viewer.ts'
import { clamp, clock, read, required, save, spoken } from './utils.ts'

const menus = new Set(['audio','dialogue','volume','quality','captions','speed','episodes','keys'])
// Only the locally embedded Windows build implements these two messages.
interface WindowBridge extends EventTarget {
  postMessage(message: 'vesper:enter' | 'vesper:leave'): void
}
const desktop = location.origin === 'https://vesper.localhost'
  ? (window as Window & { chrome?: { webview?: WindowBridge } }).chrome?.webview : undefined
// A reload can happen while a previous document owned the borderless window.
desktop?.postMessage('vesper:leave')
const numericPref = (key: string, fallback: number, max: number) => {
  const n = Number(read(key, fallback))
  return Number.isFinite(n) ? clamp(n,0,max) : fallback
}

export class Player {
  readonly host: HTMLDialogElement
  readonly close: () => void
  readonly chooseMedia: (kind: 'file' | 'stream') => void
  private title!: Title
  private ep?: Episode
  private video!: HTMLVideoElement
  private panel!: HTMLElement
  private sub!: HTMLElement
  private seek!: HTMLInputElement
  private volume!: HTMLInputElement
  private mediaEvents!: AbortController
  private sound!: SoundBoost
  private picture!: Upscaler
  private boostPreference = boostMode(read('boost','off'))
  private boostChange = 0
  private abort = new AbortController()
  private objectURL?: string
  private cues: Cue[] = []
  private track = ''
  private subtitleRevision = 0
  private captionTimer = 0
  private cc = read('cc', true)
  private size = Math.round(numericPref('size',1,2))
  private delay = 0
  private autoplay = read('auto',false)
  private menu?: Menu
  private season = 1
  private hideTimer = 0
  private spinnerTimer = 0
  private noticeTimer = 0
  private flashTimer = 0
  private lastSave = 0
  private elapsed = read('elapsed',false)
  private lastTouch = 0
  private scrubbing = false
  private wasPlaying = false
  private finished = false
  private hover = false
  private readonly stage = document.createElement('div')
  private readonly web = new BrowserFullscreen(this.stage, () => this.updateFull(), text => this.notice(text))
  private nativeFullscreen = false
  private readonly windowChanged = (event: Event) => {
    const state = (event as MessageEvent).data
    if (state === 'vesper:failed') { this.notice('Unable to switch window size.'); return }
    if (state === 'vesper:full' || state === 'vesper:window') {
      this.nativeFullscreen = state === 'vesper:full'
      this.updateFull()
    }
  }
  private streaming?: StreamingSession
  private preferredAudio?: AudioChoice
  private preferredSubtitle?: Pick<api.Caption,'language'|'code'|'source'>
  private resolving = false
  private loadingSeasons = new Set<number>()
  private failedSeasons = new Set<number>()
  private tracks: api.Caption[] = []
  private subtitleRequest?: AbortController
  private checkingCaptions = false
  private captionChecked = false
  private autoCaptionTried = false
  private downloading = ''
  private keyboard = false
  private framePreview?: FramePreview
  private readonly party: Party
  private readonly room: ReturnType<typeof partyControls>
  private guestPaused = false
  private blocked = false
  private holdForInvite = false
  private restoring = false
  private hostAway = false
  private catchUpTimer = 0
  private lastCorrection = -Infinity
  private lastKeySeek = -Infinity
  private pendingJump = false

  constructor(host: HTMLDialogElement, close: () => void, chooseMedia: (kind: 'file' | 'stream') => void, party: Party, room: ReturnType<typeof partyControls>) {
    this.host = host
    this.party = party
    this.room = room
    // The fullscreen target must stay connected when opening the next episode.
    this.stage.className = 'player-stage'
    host.replaceChildren(this.stage)
    this.close = close
    this.chooseMedia = chooseMedia
    desktop?.addEventListener('message',this.windowChanged)
  }

  private el<T extends HTMLElement = HTMLElement>(selector: string) {
    return required<T>(selector, this.host)
  }
  private action(name: string) {
    return this.host.querySelector<HTMLButtonElement>('.chrome [data-do="' + name + '"]')
  }

  open(title: Title, episode?: Episode, restart = false, followRoom = false) {
    const keepFill = title === this.title && this.host.classList.contains('fill')
    if (this.video) this.unload(title === this.title)
    if (title !== this.title) {
      this.preferredAudio = undefined
      this.preferredSubtitle = undefined
    }
    this.abort = new AbortController()
    this.title = title
    this.ep = episode
    this.season = episode?.season ?? 1
    this.menu = undefined
    this.finished = this.scrubbing = this.hover = this.keyboard = false
    this.guestPaused = this.blocked = this.holdForInvite = false
    this.hostAway = false
    this.lastCorrection = -Infinity
    this.lastKeySeek = -Infinity
    this.pendingJump = false
    this.restoring = followRoom && this.party.host
    this.cc = read('cc',true)
    this.track = ''
    this.cues = []
    this.delay = this.lastSave = 0
    this.tracks = []
    this.loadingSeasons.clear()
    this.failedSeasons.clear()
    this.resolving = !title.local
    this.checkingCaptions = this.captionChecked = this.autoCaptionTried = false
    this.host.className = title.local && !title.stream ? 'local-player' : 'stream-player'
    this.stage.innerHTML = controls(title, episode, !!document.pictureInPictureEnabled)
    if (keepFill) this.fill(true)
    this.video = this.el('video')
    const v = this.video
    this.panel = this.el('#options')
    this.sub = this.el('.captions')
    this.seek = this.el('.timeline input')
    this.volume = this.el('.volume input')
    document.title = line(title, episode) + ' · Vesper'
    if (!this.host.open) this.host.showModal()
    this.host.focus({ preventScroll: true })
    const { signal } = this.abort
    this.bindVideo()
    v.volume = numericPref('volume', .8, 1)
    v.muted = read('muted', false)
    const speed = Number(read('speed',1))
    v.defaultPlaybackRate = speeds.includes(speed) ? speed : 1
    v.playbackRate = v.defaultPlaybackRate
    const was = getPosition(title,episode)
    const at = this.party.guest || followRoom ? this.party.position : !restart && was && !was.complete ? was.elapsed : 0
    const chosen = subtitleFiles.get(positionKey(title,episode))
    if (chosen) void this.addSubtitles(chosen, true)
    this.updateVolume()
    this.updateCaptions()
    this.updateFull()
    this.wake()
    this.buffer()
    if (title.local && !title.stream) {
      const file = episode?.file ?? title.file
      if (!file) { this.error(); return }
      v.addEventListener('loadedmetadata',() => {
        if (at > 0 && at < v.duration - .25) v.currentTime = at
        this.updateDuration()
        this.updateCaptions()
      },{signal,once:true})
      this.objectURL = URL.createObjectURL(file)
      v.src = this.objectURL
      this.play()
    } else {
      if (!title.local) {
        this.room.update()
        this.partyControls()
        this.party.status('loading')
      }
      if (this.party.host && !followRoom) this.sendTime(at,false)
      this.streaming = new StreamingSession(v,at,{
        plainVideo: () => this.plainVideo(),
        loading: () => {
          this.host.classList.remove('unavailable')
          this.host.classList.add('checking-video')
          this.el('.error').hidden = true
          this.seek.disabled = true
          this.el('.loaded').style.width = '0%'
          this.buffer()
          this.party.status('loading')
          if (this.party.host && !this.restoring) this.sendTime(this.party.position,false,false,true)
        },
        ready: play => {
          this.host.classList.remove('checking-video')
          this.updateDuration()
          this.updateCaptions()
          if (this.party.guest || this.restoring) {
            this.restoring = false
            this.followClock(true)
          } else if (play && !this.holdForInvite && this.party.phase !== 'reconnecting') this.play()
          else { this.video.pause(); this.buffer(false) }
        },
        changed: () => {
          this.updateAudioButton()
          const size = this.streaming?.actual
          const mode = this.streaming?.automatic ? 'Auto · ' : ''
          this.button('quality','quality',size ? 'Video quality (Q) · ' + mode + resolutionLabel(size) : 'Video quality (Q)')
          if (this.menu === 'audio' || this.menu === 'quality') this.refreshMenu()
        },
        failed: () => this.error(),
        notice: text => this.notice(text),
      })
      if (title.local) this.streaming.openLink(title.stream!)
      else void this.resolve(title,signal)
    }
  }

  private async resolve(t: RemoteTitle, signal: AbortSignal) {
    // Title metadata gives the resolver the original audio language. Failure to
    // get optional metadata must not block playing a valid TMDB identifier.
    const metadata = api.details(t,signal).catch(() => {})
    let timer = 0
    const timeout = new Promise<void>(resolve => { timer = window.setTimeout(resolve,t.original_language ? 0 : 350) })
    await Promise.race([metadata,timeout])
    clearTimeout(timer)
    if (signal.aborted) return
    if (this.ep) {
      if (!this.party.guest && !t.seasons?.some(s => s.n === this.ep!.season) && t.seasons?.length) this.ep = firstEpisode(t)
      this.season = this.ep!.season
      this.updateEpisode()
      void this.loadSeason(this.season)
      // If the title endpoint is slow, let season controls catch up later.
      if (!t.detailed) void metadata.then(() => {
        if (!signal.aborted && t.detailed) this.updateEpisode()
      })
    } else void metadata.then(() => {
      if (signal.aborted) return
      document.title = line(t) + ' · Vesper'
      this.el('.now-playing').innerHTML = this.el('.mobile-title').innerHTML = playerTitle(t)
      this.video.setAttribute('aria-label',t.title)
    })
    try {
      let pass = 0
      for await (const result of api.resolveStreams(t,this.ep,signal,metadata)) {
        if (signal.aborted) return
        const final = ++pass === 2 || !result.partial
        this.resolving = !final
        if (!result.update) this.offerCaptions(result.captions)
        this.streaming?.receive(result.streams,final,this.preferredAudio,result.original,result.status)
        if (!result.update && final && this.menu === 'captions') void this.refreshCaptions()
      }
    } catch {
      if (signal.aborted) return
      this.resolving = false
      this.streaming?.receive([],true,this.preferredAudio,t.original_language)
      if (this.menu === 'captions') this.refreshMenu()
    }
  }

  private updateEpisode() {
    if (!this.ep) return
    this.ep = this.title.episodes?.find(e => sameEpisode(e,this.ep)) ?? this.ep
    const heading = playerTitle(this.title,this.ep)
    document.title = line(this.title,this.ep) + ' · Vesper'
    this.el('.now-playing').innerHTML = this.el('.mobile-title').innerHTML = heading
    const next = nextEpisode(this.title,this.ep)
    this.host.querySelectorAll<HTMLElement>('[data-do="next"]').forEach(b => b.hidden = !next)
    this.el('.end-screen p').textContent = next ? 'Up next' : 'Finished'
    this.el('.end-screen h2').textContent = next ? epCode(next) + '  ' + next.title : this.title.title
    this.el('.end-screen [data-do="replay"]').className = 'action ' + (next ? 'secondary' : 'primary')
    if (this.menu === 'episodes') this.refreshMenu()
  }

  private async loadSeason(n: number) {
    const t = this.title
    if (t.local || t.loadedSeasons?.has(n) || this.loadingSeasons.has(n)) return
    const {signal} = this.abort
    this.loadingSeasons.add(n)
    this.failedSeasons.delete(n)
    try {
      await api.season(t,n,signal)
      if (!signal.aborted) this.updateEpisode()
    } catch {
      if (!signal.aborted) {
        this.failedSeasons.add(n)
        if (this.menu === 'episodes' && n === this.season) this.refreshMenu()
      }
    } finally {
      if (!signal.aborted) this.loadingSeasons.delete(n)
    }
  }

  get activity(): Activity | undefined {
    const video = this.video
    if (!video || video.ended || video.error || this.finished || this.host.classList.contains('unavailable')) return
    const title = this.title.local ? 'Private video' :
      this.title.title + (this.ep ? ' · ' + epCode(this.ep) : '')
    const state = this.streaming?.state === 'loading' || !video.readyState ||
      !video.paused && video.readyState < 3 ? 'loading' : video.paused ? 'paused' : 'playing'
    return {state,title}
  }

  private get media(): PartyMedia | null {
    const { title, ep } = this
    if (title.local) return null
    return { type:title.type, id:title.id, season:ep?.season, episode:ep?.number }
  }
  matches(media: PartyMedia) {
    const current = this.media
    return current?.type === media.type && current.id === media.id &&
      current.season === media.season && current.episode === media.episode
  }
  private partyControls() {
    this.host.classList.toggle('in-party',!!this.party.code)
    this.host.classList.toggle('party-guest',this.party.guest)
    this.host.classList.toggle('shared-playback',this.party.shared && !this.hostAway)
    this.seek.disabled = !this.canSeek || !Number.isFinite(this.video.duration)
    const back = this.party.guest && !this.room.call.active ? 'Leave party and browse' : 'Back to browse'
    this.button('back','back',back)
  }
  private get canSeek() {
    return !this.party.guest || (this.party.shared && this.party.connected && !this.hostAway)
  }
  applyControl(request: Transport) {
    if (!this.party.host || !this.party.connected || !this.matches(request.media) ||
        this.streaming?.state !== 'ready' || this.scrubbing) return
    if (request.action === 'seek' && Number.isFinite(request.position)) {
      this.to(request.position)
    } else if (request.action === 'play' && this.video.paused) {
      this.holdForInvite = false
      this.play()
    } else if (request.action === 'pause') {
      this.video.pause()
      this.reportPlayback()
    } else this.reportPlayback()
  }
  partyChanged(event: PartyEvent) {
    const v = this.video
    const { party } = this
    if (event === 'connecting' || event === 'error') return
    if (event === 'roster') {
      const away = party.guest && party.members.some(m => m.id === 0 && m.status === 'reconnecting')
      if (this.hostAway !== away) this.notice(away ? 'The host is reconnecting…' : 'Host reconnected')
      this.hostAway = away
      if (party.shared) this.guestPaused = false
      this.partyControls()
      return
    }
    if (event === 'state') { this.followClock(party.jump); return }
    if (event === 'left' && !this.host.classList.contains('in-party')) return
    const guest = this.host.classList.contains('party-guest')
    clearTimeout(this.catchUpTimer)
    this.partyControls()
    if (event === 'left' || event === 'ended') {
      this.holdForInvite = this.restoring = this.blocked = this.guestPaused = this.hostAway = false
      if (guest) {
        v.pause()
        const rate = Number(read('speed',1))
        v.defaultPlaybackRate = v.playbackRate = speeds.includes(rate) ? rate : 1
      }
      this.notice(party.message || (guest ? 'You left the party' : 'Party ended'))
      this.wake()
    } else if (event === 'reconnecting') {
      v.pause()
      this.notice('Reconnecting to the party…')
    } else if (event === 'joined' && party.host) {
      this.holdForInvite = this.streaming?.state !== 'ready'
      v.pause()
      this.sendTime(v.currentTime,false)
      party.status(this.holdForInvite ? 'loading' : 'paused')
    } else if (event === 'joined' || event === 'restored') {
      this.restoring = party.host && this.streaming?.state !== 'ready'
      this.followClock(true)
    }
  }
  private sendTime(position: number, playing: boolean, jump = false, waiting = false) {
    this.party.publish({media:this.media, position, playing, waiting, rate:this.video.playbackRate},jump)
  }
  // Never propagate a guest's buffering or local pause to other viewers.
  private reportPlayback() {
    if (!this.party.connected || this.streaming?.state !== 'ready' || this.restoring) return
    const v = this.video
    const loading = !v.paused && (v.readyState < 3 || v.seeking)
    const playing = !v.paused && !v.ended && !loading && !this.scrubbing
    this.party.status(this.blocked ? 'blocked' : loading ? 'loading' : playing ? 'playing' : 'paused')
    if (this.party.host && !this.scrubbing && !v.seeking) {
      this.sendTime(v.currentTime,playing,this.pendingJump,loading)
      this.pendingJump = false
    }
  }
  private followClock(force = false) {
    const { party, video:v } = this
    const { media, playing, rate } = party.clock
    if (!party.connected || !media || !this.matches(media) || this.streaming?.state !== 'ready') return
    if (v.playbackRate !== rate) v.defaultPlaybackRate = v.playbackRate = rate
    if (this.scrubbing || this.guestPaused) return
    if (!playing) this.blocked = false
    if (this.blocked) return
    clearTimeout(this.catchUpTimer)
    const at = Math.min(party.position,Number.isFinite(v.duration) ? v.duration : Infinity)
    if (!playing && !v.paused) {
      v.pause()
      if (this.party.guest && !this.hostAway) this.notice(party.clock.waiting ? 'Waiting for the host’s video' : 'Party paused')
    }
    const drift = at - v.currentTime
    const now = performance.now()
    // A stall isn't a rewind. The host may keep reporting the same frame
    // while its decoder refills. Hold a guest that's already past the frame.
    if (!force && party.clock.waiting && !playing && drift < 0) {
      this.buffer(false)
      this.party.status('paused')
      return
    }
    // A delayed playing sample must never rewind a playing guest. Wait for
    // the room to catch up. Only an explicit seek can replay earlier frames.
    if (!force && playing && party.shared && drift < -.85) {
      v.pause()
      this.catchUpTimer = window.setTimeout(() => this.followClock(),Math.min(4000,-drift * 1000 / rate))
      return
    }
    if (force || !playing) {
      if (Math.abs(drift) > .1) v.currentTime = at
      this.lastCorrection = -Infinity
    } else if ((drift > 1 || !party.shared && drift < -.85) && !v.seeking &&
        (v.paused || v.readyState >= 3) && now - this.lastCorrection > 7000) {
      // Give a slower guest time to decode instead of invalidating its
      // buffer on every heartbeat.
      this.lastCorrection = now
      v.currentTime = at
    }
    if (playing && v.paused && at < v.duration) this.play()
    if (!playing) {
      this.buffer(false)
      this.party.status('paused')
      if (this.party.guest) this.wake()
    }
  }

  private bindVideo() {
    this.mediaEvents = new AbortController()
    const { signal } = this.mediaEvents
    this.sound = new SoundBoost(this.video,() => this.soundChanged())
    this.picture = new Upscaler(this.video,enhancement(read('enhance','off')),signal,() => {
      this.action('quality')?.classList.toggle('on',this.picture.active)
      if (this.menu === 'quality') this.refreshMenu()
    })
    this.web.bind(this.video,signal)
    this.events(signal)
  }

  // A routed element cannot return to native output. If a host rejects
  // CORS, retry on a fresh element with the same controls and position.
  private plainVideo() {
    if (!this.sound.routed) return this.video
    const previous = this.video
    const next = previous.cloneNode(false) as HTMLVideoElement
    this.mediaEvents.abort()
    this.sound.destroy()
    next.volume = previous.volume
    next.muted = previous.muted
    next.defaultPlaybackRate = previous.defaultPlaybackRate
    previous.replaceWith(next)
    this.video = next
    this.bindVideo()
    return next
  }

  private updateAudioButton() {
    const source = this.streaming?.current
    const label = this.title.local ? 'Audio (A)' : 'Audio & servers (A)'
    const track = source ? ' · ' + source.language +
      (source.original === true ? ' · Original' : source.original === false ? ' · Dub' : '') : ''
    const mode = this.sound.mode
    let summary = ''
    for (const key of ['dialogue','volume'] as const) {
      const button = this.action(key)!
      const active = mode[key] !== 'off'
      const status = this.sound.interrupted ? 'Suspended' : mode[key] === 'medium' ? 'Medium' : 'High'
      const name = effectNames[key] + ' booster · ' + (active ? status : 'Off')
      button.setAttribute('aria-label',name)
      button.dataset.tip = name
      button.classList.toggle('on',active && !this.sound.interrupted)
      button.querySelector('small')!.textContent = active ? status : ''
      if (active) summary += ' · ' + name
    }
    this.action('audio')?.classList.toggle('on',boosting(mode) && !this.sound.interrupted)
    this.button('audio','audio',label + track + summary)
  }

  private get soundMenuOpen() {
    return this.menu === 'audio' || this.menu === 'dialogue' || this.menu === 'volume'
  }

  private soundChanged() {
    this.updateAudioButton()
    if (this.soundMenuOpen) this.refreshMenu()
  }

  private async boost(mode: Boost, automatic = false) {
    const sound = this.sound
    const change = ++this.boostChange
    const applied = await sound.set(mode)
    if (this.abort.signal.aborted || this.sound !== sound || change !== this.boostChange) return
    this.soundChanged()
    if (applied && !automatic) {
      save('boost',this.boostPreference = mode)
      if (!this.soundMenuOpen) this.notice('Dialogue booster · ' + mode.dialogue)
    } else if (!applied && !automatic) this.notice('Sound boost is unavailable for this source.')
  }

  private events(signal: AbortSignal) {
    const v = this.video
    const listen = <T extends keyof HTMLMediaElementEventMap>(name: T, handler: () => void) =>
      v.addEventListener(name, handler, {signal})
    listen('loadeddata', () => {
      if (boosting(this.boostPreference) && this.sound.mode !== this.boostPreference && this.sound.available)
        void this.boost(this.boostPreference,true)
      this.soundChanged()
    })
    listen('play', () => {
      this.sound.resume()
      if (this.party.guest && (!this.party.connected || !this.party.clock.playing)) { v.pause(); return }
      this.blocked = this.guestPaused = false
      this.finished = false
      this.el('.end-screen').hidden = true
      this.button('toggle','pause','Pause (Space)')
      this.wake()
    })
    listen('playing', () => { this.sound.resume(); this.buffer(false); this.wake(); this.updateCaptions() })
    listen('ratechange', () => this.updateCaptions())
    listen('pause', () => {
      this.button('toggle', 'play','Play (Space)')
      this.wake()
      this.buffer(false)
      clearTimeout(this.captionTimer)
      if (!this.scrubbing) this.remember()
    })
    listen('waiting', () => { clearTimeout(this.captionTimer); this.buffer() })
    listen('canplay', () => this.buffer(false))
    listen('durationchange', () => this.updateDuration())
    listen('timeupdate', () => {
      this.updateTime()
      if (this.menu === 'quality') {
        const label = this.panel.querySelector('.segment-rate')
        const rate = segmentLabel(this.streaming?.segmentBitrate)
        if (label && label.textContent !== rate) label.textContent = rate
      }
      if (performance.now() - this.lastSave > 2500 && !v.paused) this.remember()
    })
    listen('progress', () => this.updateBuffer())
    listen('seeked', () => {
      if (this.party.host && this.web.native && this.streaming?.state === 'ready') this.pendingJump = true
      this.buffer(false)
      this.updateTime()
    })
    listen('volumechange', () => this.updateVolume())
    listen('ended', () => this.end())
    listen('error', () => { if (this.title.local && !this.title.stream) this.error() })
    if (!this.title.local) {
      let queued = 0
      const changed = () => {
        if (!this.party.connected || queued) return
        queued = window.setTimeout(() => { queued = 0; this.reportPlayback() },120)
      }
      for (const event of ['playing','pause','waiting','seeked','ratechange','ended','canplay'] as const) listen(event,changed)
      const pulse = window.setInterval(() => {
        if (this.party.host) this.reportPlayback()
        else if (this.party.guest) this.followClock()
      },4000)
      signal.addEventListener('abort',() => { clearTimeout(queued); clearInterval(pulse) },{once:true})
    }
    this.host.addEventListener('cancel', e => {
      e.preventDefault()
      if (this.menu) this.closeMenu()
      else if (this.nativeFullscreen || this.web.active) void this.fullscreen()
      else this.close()
    }, {signal})
    this.host.addEventListener('click', event => this.clicked(event), {signal})
    this.host.addEventListener('pointermove', e => {
      if (e.pointerType === 'mouse') {
        this.keyboard = false
        this.hover = !!(e.target as Element).closest('.control-row,.timing,.player-top button')
        this.wake()
      }
    }, {signal})
    this.host.addEventListener('pointerdown', e => {
      this.sound.resume()
      this.keyboard = false
      if (e.pointerType !== 'mouse') {
        this.hover = false
        this.lastTouch = Date.now()
      }
    }, {signal})
    this.host.addEventListener('pointerleave', e => {
      // Lifting a finger fires pointerleave before click. Waking here would
      // make the same tap hide the controls it was meant to reveal.
      if (e.pointerType !== 'mouse') return
      this.hover = false
      this.wake()
    }, {signal})
    this.host.addEventListener('dblclick', e => {
      if ((e.target as Element).closest('.picture') && Date.now() - this.lastTouch > 700) void this.fullscreen()
    }, {signal})
    this.host.addEventListener('focusin', () => { if (this.keyboard) this.wake() }, {signal})
    this.host.addEventListener('change', e => {
      const field = e.target as HTMLInputElement
      if (field.name === 'enhance') {
        const mode = enhancement(field.value)
        save('enhance',mode)
        this.picture.select(mode)
      } else if (field.name === 'boost-dialogue' || field.name === 'boost-volume') {
        void this.boost(boostMode({...this.sound.mode,[field.name.slice(6)]:field.value}))
      } else if (field.id === 'sub-file') {
        if (field.files?.[0]) void this.addSubtitles(field.files[0])
        field.value = ''
      } else if (field.matches('select')) {
        this.season = Number(field.value)
        void this.loadSeason(this.season)
        this.renderMenu()
        this.el('select').focus()
      }
    }, {signal})
    this.volume.addEventListener('input', () => {
      v.volume = Number(this.volume.value)
      v.muted = v.volume === 0
    }, {signal})
    this.seek.addEventListener('pointerdown', () => {
      if (!this.canSeek) return
      this.scrubbing = true
      this.wasPlaying = !v.paused
      v.pause()
      if (this.party.host) this.sendTime(v.currentTime,false)
    }, {signal})
    this.seek.addEventListener('input', () => this.to(Number(this.seek.value)), {signal})
    const done = () => {
      if (!this.scrubbing) return
      this.scrubbing = false
      if (this.party.guest) this.party.control('seek',v.currentTime)
      if (this.party.host) this.pendingJump = true
      if (this.party.guest ? this.party.clock.playing : this.wasPlaying) this.play()
      else this.remember()
      this.reportPlayback()
      this.wake()
    }
    window.addEventListener('pointerup', done, {signal})
    window.addEventListener('pointercancel', done, {signal})
    this.seek.addEventListener('pointermove', e => this.preview(e), {signal})
    this.seek.addEventListener('pointerleave', () => this.hidePreview(), {signal})
    document.addEventListener('keydown', e => this.key(e), {signal})
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.remember()
      else { this.sound.resume(); this.updateCaptions(); this.party.refresh() }
    }, {signal})
    window.addEventListener('pagehide', () => this.remember(), {signal})
    window.addEventListener('resize', () => this.layout(), {signal})
    listen('loadedmetadata', () => this.layout())
  }

  private button(name: string, glyph: Icon, label: string) {
    const button = this.action(name)
    if (!button) return
    button.setAttribute('aria-label',label)
    button.dataset.tip = label
    button.innerHTML = icon(glyph)
  }

  private play() {
    if (this.streaming && this.streaming.state !== 'ready') return
    const v = this.video
    v.play().catch(err => {
      if (v !== this.video || err.name === 'AbortError' || this.abort.signal.aborted) return
      this.buffer(false)
      if (err.name === 'NotAllowedError') {
        if (this.party.guest) { this.blocked = true; this.party.status('blocked') }
        this.notice('Press Play to start')
      }
      else if (!this.streaming) this.error()
    })
  }
  private toggle() {
    if (this.party.phase === 'reconnecting') return this.notice('Reconnecting to the party…')
    if (this.party.guest) {
      if (this.hostAway) return this.notice('The host is reconnecting…')
      if (this.party.shared && !(this.video.paused && this.party.clock.playing)) {
        this.party.control(this.party.clock.playing ? 'pause' : 'play')
        return
      }
      if (!this.party.clock.playing) return this.notice('The host has paused playback')
      if (this.video.paused) {
        this.blocked = this.guestPaused = false
        this.followClock(true)
      } else {
        this.guestPaused = true
        this.video.pause()
        this.notice('Paused for you. Press Play to catch up.')
      }
      return
    }
    this.holdForInvite = false
    if (this.streaming && this.streaming.state !== 'ready') {
      if (this.streaming.state === 'failed') this.open(this.title,this.ep)
      else this.streaming.togglePending()
      return
    }
    if (this.video.paused) { this.play(); this.flash('play') }
    else { this.video.pause(); this.flash('pause') }
  }
  private remember() {
    const v = this.video
    if (this.streaming && this.streaming.state !== 'ready') return
    if (this.finished || v.error || v.ended || !v.readyState || !Number.isFinite(v.duration)) return
    if (v.currentTime >= .25 || this.lastSave) {
      setPosition(this.title, this.ep, v.currentTime, v.duration)
      this.lastSave = performance.now()
    }
  }
  private end() {
    this.finished = true
    this.closeMenu()
    this.buffer(false)
    this.wake()
    setPosition(this.title, this.ep, this.video.duration, this.video.duration, true)
    if (this.party.guest) return
    const next = nextEpisode(this.title, this.ep)
    if (this.autoplay && next) this.open(this.title, next, true)
    else this.el('.end-screen').hidden = false
  }
  private to(seconds: number) {
    if (!this.canSeek || !Number.isFinite(seconds) || !Number.isFinite(this.video.duration)) return
    if (seconds < this.video.duration) {
      this.finished = false
      this.el('.end-screen').hidden = true
    }
    this.video.currentTime = clamp(seconds, 0, this.video.duration)
    if (!this.scrubbing) {
      if (this.party.host) this.pendingJump = true
      if (this.party.guest) this.party.control('seek',this.video.currentTime)
    }
    this.updateTime()
    this.wake()
  }
  private skip(delta: number) {
    this.to(this.video.currentTime + delta)
    this.flash(delta > 0 ? 'forward' : 'rewind')
  }
  private updateDuration() {
    const d = this.video.duration
    if (d > 0 && Number.isFinite(d)) {
      this.seek.max = String(d)
      this.seek.disabled = !this.canSeek
      this.updateTime()
    }
  }
  private updateTime() {
    const { currentTime: t, duration: d } = this.video
    if (!d || !Number.isFinite(d)) return
    if (!this.scrubbing) this.seek.value = String(t)
    this.seek.setAttribute('aria-valuetext',spoken(t) + ' of ' + spoken(d))
    this.el('.played').style.width = (100 * t / d) + '%'
    const label = this.el('.remaining')
    label.textContent = this.elapsed ? clock(t) + ' / ' + clock(d) : clock(d - t)
    label.setAttribute('aria-label',this.elapsed ? 'Show remaining time' : 'Show elapsed time')
    this.updateCaptions()
  }
  private updateBuffer() {
    const { buffered, currentTime: t, duration: d } = this.video
    if (!Number.isFinite(d)) return
    let end = t
    for (let i = 0; i < buffered.length; i++)
      if (buffered.start(i) <= t && buffered.end(i) >= t) end = buffered.end(i)
    this.el('.loaded').style.width = clamp(100 * end/d,0,100) + '%'
  }
  private preview(e: PointerEvent) {
    const d = this.video.duration
    if (!d || !Number.isFinite(d)) return
    const rail = this.seek.getBoundingClientRect()
    const sideways = this.host.classList.contains('sideways')
    const width = sideways ? rail.height : rail.width
    const offset = clamp(sideways ? e.clientY - rail.top : e.clientX - rail.left, 0, width)
    const time = d * offset/width
    const card = this.el('.seek-card')
    card.hidden = false
    required('span',card).textContent = clock(time)
    const thumb = required('div',card)
    if (this.objectURL && matchMedia('(hover:hover)').matches) {
      if (!this.framePreview) {
        thumb.hidden = true
        this.framePreview = new FramePreview(this.objectURL,thumb)
      }
      this.framePreview.show(time)
    } else thumb.hidden = true
    const half = this.framePreview ? clamp(innerWidth * .065,52.5,130) : card.offsetWidth / 2
    card.style.left = clamp(offset,half,width - half) + 'px'
  }
  private hidePreview() {
    this.el('.seek-card').hidden = true
    this.framePreview?.destroy()
    this.framePreview = undefined
  }

  private updateVolume() {
    const {volume,muted} = this.video
    const silent = muted || volume === 0
    this.button('mute',silent ? 'mute' : 'speaker', silent ? 'Unmute (M)' : 'Mute (M)')
    this.volume.value = String(silent ? 0 : volume)
    this.volume.style.setProperty('--fill', Number(this.volume.value) * 100 + '%')
    save('volume',volume)
    save('muted',muted)
  }
  private mute() {
    if (!this.video.volume) { this.video.volume = .6; this.video.muted = false }
    else this.video.muted = !this.video.muted
    this.flash(this.video.muted ? 'mute' : 'speaker')
  }
  private updateFull() {
    const full = this.nativeFullscreen || this.web.active
    this.host.classList.toggle('is-fullscreen',full && !this.web.inline)
    this.host.classList.toggle('is-landscape',this.web.inline)
    this.action('full')!.hidden = !desktop && !this.web.available
    this.button('full',full ? 'shrink' : 'expand', this.web.inline ? 'Exit landscape view (F)' : full ? 'Exit full screen (F)' : 'Full screen (F)')
    if (!full) this.fill(false)
    this.layout()
    if (this.web.native) this.updateCaptions()
    this.wake()
  }
  private layout() {
    this.host.classList.toggle('sideways',this.web.inline && innerHeight > innerWidth && this.video.videoWidth >= this.video.videoHeight)
    this.picture.update()
    this.fitCaption()
  }
  private fill(on: boolean) {
    this.host.classList.toggle('fill',on)
    const button = this.action('fit')!
    button.textContent = on ? 'Fit' : 'Fill'
    button.setAttribute('aria-label',on ? 'Fit entire picture' : 'Fill screen')
  }
  private async fullscreen() {
    if (desktop) desktop.postMessage(this.nativeFullscreen ? 'vesper:leave' : 'vesper:enter')
    else if (this.menu === 'full') this.closeMenu()
    else if (await this.web.toggle(!!this.party.code || this.picture.active || this.room.call.active) === 'choose') this.openMenu('full')
  }
  private async pip() {
    if (!document.pictureInPictureEnabled) return
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture()
      else await this.video.requestPictureInPicture()
    } catch { this.notice('Picture in picture isn’t available for this video.') }
  }

  private cancelSubtitle() {
    this.subtitleRequest?.abort()
    this.subtitleRequest = undefined
    this.downloading = ''
    return ++this.subtitleRevision
  }

  private offerCaptions(list: api.Caption[]) {
    for (const c of list) {
      const i = this.tracks.findIndex(t => t.url === c.url || (t.source === c.source && t.language === c.language && t.code === c.code))
      if (i < 0) this.tracks.push(c)
      else if (this.track !== this.tracks[i].url && this.downloading !== this.tracks[i].url) this.tracks[i] = c
    }
    if (this.cc && !this.track && !this.downloading && !this.autoCaptionTried && this.tracks.length &&
        !subtitleFiles.has(positionKey(this.title,this.ep))) {
      this.autoCaptionTried = true
      void this.download(this.defaultSubtitle(),true)
    }
    if (this.menu === 'captions') this.refreshMenu()
  }

  private defaultSubtitle() {
    const pref = this.preferredSubtitle
    const match = (c: api.Caption) => pref?.code ? c.code === pref.code : c.language === pref?.language
    return this.tracks.find(c => match(c) && c.source === pref?.source)
      ?? this.tracks.find(match) ?? this.tracks.find(c => c.default) ?? this.tracks[0]
  }

  private async refreshCaptions() {
    if (this.title.local || this.tracks.length || this.captionChecked || this.checkingCaptions || this.resolving) return
    const {signal} = this.abort
    this.checkingCaptions = true
    this.captionChecked = true
    if (this.menu === 'captions') this.refreshMenu()
    try {
      const list = await api.availableCaptions(this.title,this.ep,signal)
      if (!signal.aborted) this.offerCaptions(list)
    } catch {
      if (!signal.aborted) this.captionChecked = false
    } finally {
      if (!signal.aborted) {
        this.checkingCaptions = false
        if (this.menu === 'captions') this.refreshMenu()
      }
    }
  }

  private async download(caption: api.Caption, automatic = false) {
    const revision = this.cancelSubtitle()
    this.subtitleRequest = new AbortController()
    this.downloading = caption.url
    const {signal} = this.subtitleRequest
    if (this.menu === 'captions') this.refreshMenu()
    try {
      const cues = await readSubtitles(await api.fetchCaption(caption,signal))
      if (revision !== this.subtitleRevision || signal.aborted) return
      this.cues = cues
      this.track = caption.url
      this.delay = 0
      this.cc = true
      if (!automatic) {
        const {language,code,source} = caption
        this.preferredSubtitle = {language,code,source}
        save('cc',true)
        if (this.menu === 'captions') this.closeMenu()
        this.notice(api.captionLabel(caption))
      }
      this.updateCaptions()
    } catch {
      if (revision === this.subtitleRevision && !signal.aborted) this.notice('Couldn’t load subtitles. Try another track.')
    } finally {
      if (revision === this.subtitleRevision) {
        this.downloading = ''
        if (this.menu === 'captions') this.refreshMenu()
      }
    }
  }

  async addSubtitles(file: File, restore = false) {
    const revision = this.cancelSubtitle()
    try {
      const cues = await readSubtitles(file)
      if (revision !== this.subtitleRevision) return
      this.cues = cues
      this.track = 'local'
      subtitleFiles.set(positionKey(this.title,this.ep),file)
      if (!restore) save('cc',this.cc = true)
      this.delay = 0
      if (!restore) this.closeMenu()
      this.updateCaptions()
      if (!restore) this.notice('Subtitles loaded')
    } catch (e) {
      if (revision === this.subtitleRevision) this.notice((e as Error).message)
    }
  }
  private updateCaptions() {
    const enabled = !!this.track && this.cc
    this.web.captions(this.cues,this.delay,enabled)
    this.action('captions')!.classList.toggle('on',enabled)
    const time = this.video.currentTime - this.delay
    const { text, nextChange } = enabled ? cueFrame(this.cues,time) : { text: '', nextChange: Infinity }
    // A short line can start and finish between two media timeupdate events.
    // Only wake for an imminent cue boundary, and re-sync on seeks or rate changes.
    clearTimeout(this.captionTimer)
    if (!this.video.paused && this.video.readyState >= 3 && !document.hidden) {
      const ms = (nextChange - time) * 1000 / this.video.playbackRate
      if (ms < 1000) this.captionTimer = window.setTimeout(() => this.updateCaptions(),Math.max(16, ms + 2))
    }
    if (this.sub.textContent !== text || this.sub.dataset.size !== String(this.size)) {
      this.sub.dataset.size = String(this.size)
      this.sub.textContent = text
      this.fitCaption()
    }
  }
  private fitCaption() {
    if (!this.sub || !this.sub.textContent) return
    this.sub.style.fontSize = ''
    const height = this.stage.clientHeight
    const cap = Math.max(32, Math.min(height * .34, height - 180))
    let px = parseFloat(getComputedStyle(this.sub).fontSize)
    // Keep long multiline or unbroken cues inside the picture, including on a phone.
    for (let i = 0; i < 7 && this.sub.scrollHeight > cap && px > 12; i++) {
      px = Math.max(12, px * .87)
      this.sub.style.fontSize = px + 'px'
    }
    this.host.style.setProperty('--cue-height', this.sub.offsetHeight + 'px')
  }
  private setCaptions(on: boolean) {
    if (!on) this.cancelSubtitle()
    if (on && !this.track) {
      if (this.tracks.length) void this.download(this.defaultSubtitle())
      else if (this.title.local) this.el<HTMLInputElement>('#sub-file').click()
      else if (this.menu !== 'captions') this.openMenu('captions')
      return
    }
    save('cc',this.cc = on)
    this.updateCaptions()
    this.closeMenu()
    this.notice(on ? 'Subtitles on' : 'Subtitles off')
  }
  private refreshMenu() {
    if (!this.menu) return
    const old = this.panel.scrollTop
    const focus = this.panel.contains(document.activeElement) ? document.activeElement as HTMLElement : null
    this.renderMenu()
    this.panel.scrollTop = old
    if (focus) {
      const selector = focus.matches('select') ? 'select' : focus.dataset.do ? '[data-do="' + focus.dataset.do + '"]' : ''
      if (selector) this.panel.querySelector<HTMLElement>(selector)?.focus({preventScroll:true})
    }
    this.fitCaption()
  }
  private renderMenu() {
    if (!this.menu) return
    this.panel.className = 'panel-' + this.menu
    switch (this.menu) {
      case 'full':
        this.panel.innerHTML = fullscreenMenu(this.room.call.active)
        break
      case 'episodes':
        this.panel.innerHTML = episodeMenu(this.title,this.ep!,this.season,this.autoplay)
        if (this.failedSeasons.has(this.season)) this.el('.ep-rows').innerHTML =
          '<button class="season-status" data-do="retry-season">Couldn’t load episodes. Retry</button>'
        break
      case 'audio':
        this.panel.innerHTML = audioMenu(this.streaming,this.sound.mode,this.sound.available,this.sound.interrupted)
        break
      case 'dialogue': case 'volume':
        this.panel.innerHTML = soundMenu(this.menu,this.sound.mode,this.sound.available,this.sound.interrupted)
        break
      case 'quality':
        this.panel.innerHTML = qualityMenu(this.streaming,this.picture,this.video)
        break
      case 'captions':
        this.panel.innerHTML = captionMenu({
          local:subtitleFiles.get(positionKey(this.title,this.ep))?.name,
          on:this.cc && !!this.track, selected:this.track, tracks:this.tracks, downloading:this.downloading,
          size:this.size, delay:this.delay, loading:this.resolving || this.checkingCaptions,
        })
        break
      case 'speed':
        this.panel.innerHTML = speedMenu(this.video.playbackRate)
        break
      case 'keys':
        this.panel.innerHTML = shortcutMenu(!!this.streaming)
        break
    }
  }
  private openMenu(which: Menu) {
    if (!this.action(which)) return
    if (this.menu === which) { this.closeMenu(); return }
    this.closeMenu()
    this.menu = which
    this.action(which)!.setAttribute('aria-expanded','true')
    this.season = this.ep?.season ?? 1
    if (which === 'episodes') void this.loadSeason(this.season)
    if (which === 'captions') void this.refreshCaptions()
    this.renderMenu()
    this.panel.hidden = false
    this.fitCaption()
    this.panel.scrollTop = 0
    this.panel.querySelector<HTMLElement>('[aria-current]')?.scrollIntoView({block:'nearest'})
    if (this.keyboard) this.panel.querySelector<HTMLElement>('select, input:checked:enabled, button[aria-pressed="true"],button')?.focus()
    this.wake()
  }
  private closeMenu() {
    if (this.menu) {
      const button = this.action(this.menu)
      button?.setAttribute('aria-expanded','false')
      if (this.keyboard) button?.focus({preventScroll:true})
      this.panel.hidden = true
      this.panel.innerHTML = ''
      this.menu = undefined
      this.fitCaption()
      this.wake()
    }
  }
  private clicked(e: MouseEvent) {
    const target = e.target as HTMLElement
    const button = target.closest<HTMLButtonElement>('button')
    const what = button?.dataset.do ?? ''
    if (this.menu === 'full' && what === 'full') { this.closeMenu(); return }
    if (this.party.guest && (button?.dataset.action === 'episode' ||
      ['next','episodes','auto','replay','speed'].includes(what) || what.startsWith('rate-'))) return
    if (this.menu && !this.panel.contains(target) && !menus.has(what)) {
      this.closeMenu()
      if (!button) return
    }
    if (!button) {
      if (!target.closest('.picture')) return
      if (Date.now() - this.lastTouch < 700) {
        if (this.host.classList.contains('quiet')) this.wake()
        else if (this.video.paused) this.toggle()
        else this.hide()
      } else this.toggle()
      return
    }
    this.wake()
    if (button.dataset.action === 'episode') {
      const ep = this.title.episodes?.find(ep => ep.season === Number(button.dataset.season) && ep.number === Number(button.dataset.number))
      if (sameEpisode(ep,this.ep)) this.closeMenu()
      else if (ep) this.open(this.title,ep)
      return
    }
    if (menus.has(what)) { this.openMenu(what as Menu); return }
    this.do(what)
  }

  private do(action: string) {
    if (action.startsWith('track-')) {
      const caption = this.tracks[Number(action.slice(6))]
      if (caption) void this.download(caption)
      return
    }
    if (this.streaming && (action.startsWith('source-') || action.startsWith('quality-'))) {
      const session = this.streaming
      this.closeMenu()
      this.remember()
      if (action.startsWith('source-')) {
        session.choose(Number(action.slice(7)))
        if (session.current) this.preferredAudio = audioChoice(session.current)
      } else {
        const mode = action.slice(8)
        session.quality(mode === 'hd' || mode === 'best' ? mode : mode === 'auto' ? undefined : Number(mode))
      }
      return
    }
    switch (action) {
      case 'party': this.room.show(); return
      case 'retry': this.open(this.title,this.ep); return
      case 'allow-lower': this.streaming?.quality(); return
      case 'servers': this.openMenu('audio'); return
      case 'retry-season': void this.loadSeason(this.season); this.renderMenu(); return
      case 'back': this.close(); return
      case 'open': this.chooseMedia('file'); return
      case 'open-stream': this.chooseMedia('stream'); return
      case 'toggle': this.toggle(); break
      case 'mute': this.mute(); break
      case 'rewind': this.skip(-10); break
      case 'forward': this.skip(10); break
      case 'replay': this.to(0); this.play(); break
      case 'full': void this.fullscreen(); break
      case 'video-full': this.closeMenu(); this.web.enterVideo(); break
      case 'landscape': this.closeMenu(); this.web.enterLandscape(); break
      case 'fit': this.fill(!this.host.classList.contains('fill')); this.picture.update(); break
      case 'pip': void this.pip(); break
      case 'time': save('elapsed',this.elapsed = !this.elapsed); this.updateTime(); break
      case 'next': {
        const next = nextEpisode(this.title,this.ep)
        if (next) this.open(this.title,next)
        return
      }
      case 'auto': {
        save('auto',this.autoplay = !this.autoplay)
        this.el('.autoplay').setAttribute('aria-checked',String(this.autoplay))
        return
      }
      case 'cc-local': {
        const file = subtitleFiles.get(positionKey(this.title,this.ep))
        if (file) void this.addSubtitles(file)
        return
      }
      case 'cc-off': this.setCaptions(false); return
      case 'sub-file': this.el<HTMLInputElement>('#sub-file').click(); return
      case 'sync': case 'earlier': case 'later': {
        const change = action === 'later' ? .25 : -.25
        this.delay = action === 'sync' ? 0 : clamp(this.delay+change, -60, 60)
        break
      }
      default:
        if (action.startsWith('size-')) save('size',this.size = Number(action.slice(5)))
        if (action.startsWith('rate-')) {
          this.video.defaultPlaybackRate = this.video.playbackRate = Number(action.slice(5))
          save('speed',this.video.playbackRate)
          this.closeMenu()
          return
        }
    }
    if (this.menu === 'captions') {
      this.updateCaptions()
      const top = this.panel.scrollTop
      this.renderMenu()
      this.panel.scrollTop = top
      if (this.keyboard) this.panel.querySelector<HTMLElement>('[data-do="' + action + '"]')?.focus()
    }
  }

  private key(e: KeyboardEvent) {
    if (e.metaKey || e.altKey || e.ctrlKey || e.defaultPrevented || this.room.dialog.open) return
    const target = e.target as HTMLElement
    if (target.closest('.call-dock') && [' ', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
    const key = e.key.toLowerCase()
    this.sound.resume()
    if (target.matches('.boost-modes input') && (key === ' ' || key === 'enter' || key.startsWith('arrow'))) return
    if (this.party.guest && (/^(n|e)$/.test(key) || !this.canSeek && /^(arrowleft|arrowright|j|l|home|end|[0-9])$/.test(key))) {
      e.preventDefault()
      this.notice(!this.party.shared ? 'The host controls playback' :
        key === 'n' || key === 'e' ? 'The host chooses episodes' : 'Waiting for the party to reconnect…')
      return
    }
    // A held key can repeat several dozen times a second. Keep guest
    // requests comfortably below the room's message limit.
    if (this.party.guest && /^(arrowleft|arrowright|j|l|home|end|[0-9])$/.test(key)) {
      const now = performance.now()
      if (e.repeat && now - this.lastKeySeek < 250) { e.preventDefault(); return }
      this.lastKeySeek = now
    }
    if (key === 'tab') {
      this.keyboard = true
      this.wake()
      return
    }
    if (target.matches('select')) return
    if (key === 'escape') {
      if (this.menu) { e.preventDefault(); this.closeMenu() }
      return
    }
    if (target.matches('button') && this.keyboard && (key === ' ' || key === 'enter')) return
    if (this.menu && (key === 'arrowdown' || key === 'arrowup')) {
      e.preventDefault()
      this.keyboard = true
      const choices = [...this.panel.querySelectorAll<HTMLElement>('button,select')]
      const i = choices.indexOf(target)
      choices[(i + (key === 'arrowup' ? -1 : 1) + choices.length) % choices.length]?.focus()
      return
    }
    if (target.matches('input[type="range"]') && this.keyboard) {
      if (target === this.volume && key.startsWith('arrow')) return
      if (target === this.seek && ['arrowup','arrowdown'].includes(key)) {
        e.preventDefault()
        this.skip(key === 'arrowup' ? 10 : -10)
        return
      }
    }
    switch (key) {
      case ' ': case 'k': case 'enter': if (!e.repeat) this.toggle(); break
      case 'arrowleft': case 'j': this.skip(-10); break
      case 'arrowright': case 'l': this.skip(10); break
      case 'arrowup': case 'arrowdown':
        this.video.volume = clamp(this.video.volume + (key === 'arrowup' ? .05 : -.05),0,1)
        this.video.muted = !this.video.volume
        this.flash(this.video.muted ? 'mute' : 'speaker', Math.round(this.video.volume * 100) + '%')
        break
      case 'm': this.mute(); break
      case 'b': if (!e.repeat) void this.boost({...this.sound.mode,dialogue:this.sound.mode.dialogue === 'off' ? 'medium' : 'off'}); break
      case 'f': void this.fullscreen(); break
      case 'p': void this.pip(); break
      case 'c': this.setCaptions(!this.cc || (!this.track && !this.downloading)); break
      case 'a': this.keyboard = true; this.openMenu('audio'); break
      case 'q': this.keyboard = true; this.openMenu('quality'); break
      case 'n': this.do('next'); break
      case 'e': this.keyboard = true; this.openMenu('episodes'); break
      case '?': this.keyboard = true; this.openMenu('keys'); break
      case 'home': this.to(0); break
      case 'end': this.to(this.video.duration); break
      default:
        if (/^[0-9]$/.test(key)) this.to(Number(key) / 10 * this.video.duration)
        else return
    }
    e.preventDefault()
    this.wake()
  }

  private wake() {
    this.host.classList.remove('quiet')
    clearTimeout(this.hideTimer)
    if (!this.video.paused && !this.menu && !this.scrubbing && !this.hover && !this.keyboard)
      this.hideTimer = window.setTimeout(() => this.hide(), 2400)
  }
  private hide() {
    if (this.host.querySelector('.call-dock.pressing,.call-panel:not([hidden])')) {
      this.wake()
      return
    }
    if (!this.video.paused && !this.menu && !this.scrubbing) this.host.classList.add('quiet')
  }
  private buffer(show = true) {
    clearTimeout(this.spinnerTimer)
    const spinner = this.el('.buffering')
    if (show) this.spinnerTimer = window.setTimeout(() => {
      if (this.video.readyState < 3 && !this.video.error && !this.scrubbing) spinner.hidden = false
    },360)
    else spinner.hidden = true
  }
  private error() {
    this.party.status('error')
    if (this.party.host) this.sendTime(this.party.position,false)
    this.buffer(false)
    if (this.menu !== 'audio') this.closeMenu()
    this.host.classList.remove('quiet')
    this.host.classList.add('unavailable')
    this.el('.error').hidden = false
    const checking = !!this.streaming?.status?.pending.length && !this.streaming.streams.length
    const hasFailures = !!this.streaming?.status?.unavailable.length
    const audioUnavailable = this.streaming?.audioUnavailable
    const original = this.streaming?.originalName
    const hdUnavailable = this.streaming?.hdUnavailable
    const rejected = this.streaming?.rejectedResolution
    this.el('.error h2').textContent = checking ? 'Checking more providers' :
      audioUnavailable ? 'Choose audio' : hdUnavailable ? '1080p unavailable' : 'Can’t play this video'
    if (this.title.local) {
      const unsupported = this.streaming?.unsupported
      this.el('.error p').textContent = !this.title.stream
        ? 'The file may be damaged or use an unsupported codec. Try an H.264 MP4 or a WebM file.'
        : unsupported ? 'This browser can’t play ' + unsupported + '. Try a direct MP4 link or another browser.'
        : hdUnavailable ? 'This stream can’t play at 1080p or higher. Try allowing lower quality.'
        : 'The link may have expired, or the host may block browser playback. Try a fresh direct link.'
      const another = this.host.querySelector<HTMLElement>('[data-do="open-stream"]')
      if (another) {
        this.el('[data-do="allow-lower"]').hidden = !hdUnavailable
        this.el('[data-do="retry"]').hidden = !!unsupported
        another.className = 'action ' + (unsupported ? 'primary' : 'secondary')
      }
      return
    }
    this.el('.error p').textContent = checking ? 'Playback will start if an original audio track becomes available.'
      : audioUnavailable ? 'No provider confirmed ' + (original ? 'the original ' + original + ' audio' : 'the original audio') + '. Choose a track to play.'
      : hdUnavailable ? 'No server could play this audio at 1080p or higher.' +
        (rejected ? ' A server supplied ' + rejected.width + ' × ' + rejected.height + '.' : '')
        : this.streaming?.streams.length ? 'These servers couldn’t play the video. Retry or choose a server.'
        : hasFailures ? 'No playable streams were found. Check Audio & servers for details or try again later.'
        : 'No playable streams were found. Check your connection or try again later.'
    const servers = this.host.querySelector<HTMLElement>('[data-do="servers"]')
    if (servers) {
      servers.hidden = !this.streaming?.streams.length && !checking && !hasFailures
      servers.className = 'action ' + (audioUnavailable ? 'primary' : 'secondary')
      this.el('[data-do="retry"]').className = 'action ' + (audioUnavailable ? 'secondary' : 'primary')
    }
    const lower = this.host.querySelector<HTMLElement>('[data-do="allow-lower"]')
    if (lower) lower.hidden = !hdUnavailable
  }
  private flash(glyph: Icon, text = '') {
    const el = this.el('.feedback')
    el.hidden = false
    el.innerHTML = icon(glyph) + text
    clearTimeout(this.flashTimer)
    this.flashTimer = window.setTimeout(() => { el.hidden = true },400)
  }
  private notice(text: string) {
    const el = this.el('.notice')
    el.textContent = text
    el.hidden = false
    clearTimeout(this.noticeTimer)
    this.noticeTimer = window.setTimeout(() => { el.hidden = true },2300)
  }
  private unload(retry = false) {
    clearTimeout(this.catchUpTimer)
    this.remember()
    if (!retry && this.title.local && this.title.stream) subtitleFiles.delete(positionKey(this.title,this.ep))
    this.hidePreview()
    this.abort.abort()
    this.mediaEvents.abort()
    this.sound.destroy()
    this.cancelSubtitle()
    for (const c of this.tracks) if (c.temporary) void api.releaseCaption(c)
    this.streaming?.destroy()
    this.streaming = undefined
    for (const timer of [this.hideTimer,this.spinnerTimer,this.flashTimer,this.noticeTimer,this.captionTimer]) clearTimeout(timer)
    if (document.pictureInPictureElement === this.video) void document.exitPictureInPicture().catch(() => {})
    this.video.pause()
    this.video.removeAttribute('src')
    this.video.load()
    if (this.objectURL) URL.revokeObjectURL(this.objectURL)
    this.objectURL = undefined
  }
  destroy() {
    this.unload()
    desktop?.removeEventListener('message',this.windowChanged)
    desktop?.postMessage('vesper:leave')
    this.web.destroy()
    this.host.close()
    this.host.replaceChildren()
  }
}
