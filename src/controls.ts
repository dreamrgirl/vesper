import { captionLabel, type Caption } from './api.ts'
import { boostLevels, type Boost, type Effect } from './sound.ts'
import type { StreamingSession } from './streaming.ts'
import type { Upscaler } from './upscale.ts'
import { resolutionLabel } from './quality.ts'
import { orderedSources } from './audio.ts'
import { type Title, type Episode, epCode, nextEpisode } from './catalog.ts'
import { type Icon, icon } from './icons.ts'
import { esc } from './utils.ts'
import { episodeRows, seasonPicker } from './views.ts'

export type Menu = 'audio' | 'quality' | 'episodes' | 'captions' | 'speed' | 'keys' | 'full' | Effect
export const speeds = [.5, .75, 1, 1.25, 1.5, 1.75, 2]
export const sizes = ['Small','Medium','Large'] as const

function control(action: string, name: Icon, label: string, menu = false, hidden = false) {
  return `<button class="control" data-do="${action}" aria-label="${label}" data-tip="${label}"${hidden ? ' hidden' : ''}
    ${menu ? 'aria-expanded="false" aria-controls="options"' : ''}>${icon(name)}</button>`
}

export const effectNames = {dialogue:'Dialogue',volume:'Volume'}
function boostButton(effect: Effect) {
  const name = effectNames[effect]
  return `<button class="control boost-button" data-do="${effect}" aria-label="${name} booster" data-tip="${name} booster"
    aria-expanded="false" aria-controls="options">${icon(effect)}<span>${name}</span><small></small></button>`
}

export function playerTitle(t: Title, ep?: Episode) {
  return `<strong>${esc(t.title)}</strong>${ep ? '<span>' + epCode(ep) + '  ' + esc(ep.title) + '</span>' : ''}`
}

export function controls(t: Title, ep: Episode | undefined, pip: boolean) {
  const next = nextEpisode(t, ep)
  const heading = playerTitle(t,ep)
  return `<div class="picture">
    <video playsinline preload="auto" disableRemotePlayback aria-label="${esc(t.title)}"></video>
  </div>
  <div class="caption-layer"><div class="captions" dir="auto"></div></div>
  <div class="buffering" role="status" hidden><span class="sr-only">Loading video</span></div>
  <div class="feedback" aria-hidden="true" hidden></div>
  <div class="error" role="alert" hidden>
    ${icon('video')}<h2>Can’t play this video</h2><p></p>
    ${t.local && !t.stream ? '<button class="action primary" data-do="open">' + icon('folder') + 'Open another file</button>'
      : `<div class="cta">
        <button class="action primary" data-do="retry">Retry</button>
        <button class="action secondary" data-do="allow-lower" hidden>Allow lower quality</button>
        ${t.local ? '<button class="action secondary" data-do="open-stream">Open another link</button>'
          : '<button class="action secondary" data-do="servers" hidden>Audio &amp; servers</button>'}
      </div>`}
  </div>
  <div class="player-top chrome">
    ${control('back','back','Back to browse')}
    <div class="mobile-title">${heading}</div>
    <div class="top-tools">
      ${boostButton('dialogue')}
      ${boostButton('volume')}
      <button data-do="fit" aria-label="Fill screen">Fill</button>
      ${t.local ? '' : control('party','people','Watch party')}
      ${control('open','folder','Open video (Ctrl+O)')}
      ${control('keys','keyboard','Keyboard shortcuts (?)', true)}
    </div>
  </div>
  <div class="end-screen" hidden>
    <p>${next ? 'Up next' : 'Finished'}</p>
    <h2>${next ? epCode(next) + '  ' + esc(next.title) : esc(t.title)}</h2>
    <div class="cta">
      ${ep ? '<button data-do="next" class="action primary"' + (next ? '' : ' hidden') + '>' + icon('next') + 'Next episode</button>' : ''}
      <button data-do="replay" class="action ${next ? 'secondary' : 'primary'}">${icon('replay')}Replay</button>
    </div>
  </div>
  <div class="player-bottom chrome">
    <div class="timing">
      <div class="timeline">
        <div class="track"><div class="loaded"></div><div class="played"></div></div>
        <input type="range" min="0" max="1" value="0" step="0.01" aria-label="Seek" disabled>
        <div class="seek-card" hidden><div></div><span>0:00</span></div>
      </div>
      <button data-do="time" class="remaining" aria-label="Show elapsed time">0:00</button>
    </div>
    <div class="control-row">
      <div class="transport">
        ${control('toggle','play','Play (Space)')}
        ${control('rewind','rewind','Back 10 seconds (←)')}
        ${control('forward','forward','Forward 10 seconds (→)')}
      </div>
      <div class="volume">
        ${control('mute','speaker','Mute (M)')}
        <div class="volume-slider"><input type="range" min="0" max="1" step=".01" aria-label="Volume"></div>
      </div>
      <div class="now-playing">${heading}</div>
      <div class="options-row">
        ${ep ? control('next','next','Next episode (N)',false,!next) : ''}
        ${ep ? control('episodes','episodes','Episodes (E)',true) : ''}
        ${control('audio','audio',t.local ? 'Audio (A)' : 'Audio &amp; servers (A)',true)}
        ${control('captions','captions','Subtitles (C)',true)}
        ${control('quality','quality','Video quality (Q)',true)}
        ${control('speed','speed','Playback speed',true)}
        ${pip ? control('pip','pip','Picture in picture (P)') : ''}
        ${control('full','expand','Full screen (F)')}
      </div>
    </div>
  </div>
  <section id="options" aria-label="Player options" hidden></section>
  <div class="notice" role="status" hidden></div>
  <input type="file" accept=".vtt,.srt,text/vtt,application/x-subrip" hidden id="sub-file">`
}

export function fullscreenMenu(inCall: boolean) {
  return `<h3>Full screen</h3>
    <div class="choice">
      <button data-do="video-full"><span>Video full screen<small>Hides Vesper controls${inCall ? ' and cameras. Your mic and camera can stay on' : ' and upscaling'}.</small></span>${icon('expand')}</button>
      <button data-do="landscape"><span>Vesper landscape<small>Keep Vesper controls${inCall ? ' and cameras' : ''}. Safari’s bars may stay visible.</small></span>${icon('video')}</button>
    </div>
    <p class="option-status">For Vesper without Safari’s address bar, tap Share → Add to Home Screen, enable Open as Web App, then launch Vesper from its icon.</p>`
}

function option(name: string, action: string, selected: boolean, description?: string) {
  return `<button data-do="${action}" aria-pressed="${selected}"><span>${esc(name)}${description ? '<small>' + esc(description) + '</small>' : ''}</span>${selected ? icon('check') : ''}</button>`
}

export interface CaptionOptions {
  local?: string
  tracks: Caption[]
  selected?: string
  on: boolean
  size: number
  delay: number
  downloading?: string
  loading: boolean
}
export function captionMenu({local,tracks,selected,on,size,delay,downloading,loading}: CaptionOptions) {
  return `<h3>Subtitles</h3>
    <div class="choice">
      ${option('Off', 'cc-off', !on)}
      ${local ? option(local,'cc-local',on && selected === 'local') : ''}
      ${tracks.map((c,i) => option(captionLabel(c) + (downloading === c.url ? ' …' : ''),'track-' + i,on && c.url === selected)).join('')}
      ${!tracks.length && !local ? '<p class="option-status" role="status">' + (loading ? 'Looking for subtitles…' : 'No subtitles available') + '</p>' : ''}
      <button data-do="sub-file">Open SRT or VTT${icon('folder')}</button>
    </div>
    <div class="customize">
      <h4>Text size</h4>
      <div class="size-buttons">${sizes.map((sizeName,i) => option(sizeName, 'size-' + i, i === size)).join('')}</div>
      <div class="offset">
        <h4>Timing</h4>
        <button data-do="earlier" aria-label="Show subtitles 0.25 seconds earlier">−</button>
        <button data-do="sync" aria-label="Reset subtitle timing" title="Reset timing">${delay > 0 ? '+' : ''}${delay.toFixed(2)}s</button>
        <button data-do="later" aria-label="Show subtitles 0.25 seconds later">+</button>
      </div>
    </div>`
}

export function soundMenu(effect: Effect, mode: Boost, available: boolean, interrupted: boolean, compact = false) {
  const hint = !available ? 'Boost is unavailable for this source.' :
    interrupted ? 'Audio is suspended. Tap the player to resume.' :
    effect === 'dialogue' ? 'Brings voices forward and softens background effects.' :
    'Lifts quiet sounds and limits sudden peaks.'
  return `<fieldset class="sound-boost"${available ? '' : ' disabled'}>
    <legend>${effectNames[effect]} booster</legend>
    <div class="boost-modes">${boostLevels.map(value =>
      '<label><input type="radio" name="boost-' + effect + '" data-do="boost-' + effect + '-' + value + '" value="' + value + '"' +
      (value === mode[effect] ? ' checked' : '') + '><span>' +
      ({off:'Off',medium:'Medium',high:'High'})[value] + '</span></label>').join('')}</div>
    ${compact && (effect === 'dialogue' || available && !interrupted) ? '' : '<p role="status">' + hint + '</p>'}
  </fieldset>`
}

function providerIssue(code?: string) {
  if (code === 'http_401' || code === 'http_403') return 'Server access denied'
  if (code === 'http_429') return 'Request limit reached'
  if (code === 'timeout') return 'Request timed out'
  if (code === 'busy') return 'Server busy'
  if (code === 'browser_unavailable') return 'Server browser unavailable'
  if (code === 'verification_error') return 'Provider verification failed'
  if (code === 'navigation_failed' || code === 'player_error' || code?.startsWith('http_')) return 'Provider unavailable'
  return 'No source found'
}

export function audioMenu(session: StreamingSession | undefined, mode: Boost, available: boolean, interrupted: boolean) {
  const boost = soundMenu('dialogue',mode,available,interrupted,true) + soundMenu('volume',mode,available,interrupted,true)
  if (!session) return '<h3>Audio</h3>' + boost
  const buttons = orderedSources(session.streams).map(({s,i}) => {
    const selected = session.index === i && session.state !== 'failed'
    const source = [s.providerName, s.server !== s.providerName && s.server !== 'main' ? s.server : '',
      selected && s.direct_play_url ? (session.usingDirect ? 'Direct' : 'Standard route') : '',
      s.height ? 'Up to ' + resolutionLabel({width:s.width || 0,height:s.height}) : '',
      s.bandwidth ? (s.bandwidth/1_000_000).toFixed(1) + ' Mbps' : ''].filter(Boolean)
    const label = s.language + (s.original === true ? ' · Original' : s.original === false ? ' · Dub' :
      session.isLink || s.language === 'Unknown language' ? '' : ' · Unverified')
    return `<button data-do="source-${i}" aria-pressed="${selected}">
      <span>${esc(label)}<small>${esc(source.join(' · '))}</small></span>${selected ? icon('check') : ''}
    </button>`
  }).join('')
  const note = session.audioUnavailable
    ? '<p class="option-status">' + esc(session.originalName || 'Original audio') + ' could not be confirmed. Choose a track to play.</p>' : ''
  const summary = (title: string,names?: string[]) => names?.length
    ? '<p class="option-status providers">' + title + '<small>' + esc(names.join(' · ')) + '</small></p>' : ''
  const failures = new Map<string,string[]>()
  for (const name of session.status?.unavailable ?? []) {
    const reason = providerIssue(session.status?.issues?.[name])
    failures.set(reason,[...(failures.get(reason) ?? []),name])
  }
  const progress = summary('Checking providers…',session.status?.pending) +
    [...failures].map(([reason,names]) => summary(reason,names)).join('')
  const empty = session.state === 'failed' ? 'No servers available' : 'Looking for servers…'
  const heading = session.isLink ? 'Audio' : 'Audio &amp; servers'
  return '<h3>' + heading + '</h3>' + boost + '<div class="choice">' + note + buttons +
    (progress ? '<div role="status">' + progress + '</div>' : buttons ? '' : '<p class="option-status">' + empty + '</p>') + '</div>'
}

export function segmentLabel(bps?: number) {
  if (!bps || !Number.isFinite(bps)) return ''
  return 'Segment · ' + (bps >= 1_000_000 ? (bps/1_000_000).toFixed(1)+' Mbps' : Math.round(bps/1000)+' kbps')
}

function enhanceMenu(picture: Upscaler) {
  return `<fieldset class="sound-boost upscale">
    <legend>On-device upscaling</legend>
    <div class="boost-modes">${(['off','natural','sharp'] as const).map(value =>
      '<label><input type="radio" name="enhance" data-do="enhance-' + value + '" value="' + value + '"' +
      (value === picture.mode ? ' checked' : '') + '><span>' +
      ({off:'Off',natural:'Natural',sharp:'Sharp'})[value] + '</span></label>').join('')}</div>
    <p role="status">${esc(picture.description)}</p>
  </fieldset>`
}

export function qualityMenu(session: StreamingSession | undefined, picture: Upscaler, video: HTMLVideoElement) {
  const actual = session ? session.actual : video.videoWidth ? {width:video.videoWidth,height:video.videoHeight} : undefined
  const title = '<h3>Video quality</h3>'
  if (!session || session.isLink && session.current?.kind === 'file') {
    const label = actual ? resolutionLabel(actual) + ' · ' + actual.width + ' × ' + actual.height : 'Video file'
    return title + '<p class="option-status">' + label + '<small>This file has one resolution.</small></p>' + enhanceMenu(picture)
  }
  const buttons = session.qualities.map(q =>
    option((q.advertised ? 'Up to ' : '') + resolutionLabel(q),'quality-' + q.height,q.height === session.height)).join('')
  return title + '<div class="choice">' +
    (actual ? '<p class="option-status">' + (session.automatic ? 'Auto · ' : 'Playing at ') + resolutionLabel(actual) + ' · ' + actual.width + ' × ' + actual.height +
      '<small class="segment-rate">' + segmentLabel(session.segmentBitrate) + '</small></p>' : '') +
    '</div>' + enhanceMenu(picture) + '<div class="choice">' +
    option('Best available','quality-best',session.best,'Prefers higher resolution and bitrate') +
    option('1080p minimum','quality-hd',session.minimumHD,'Keeps playback at 1080p or higher') +
    option('Auto','quality-auto',session.automatic,'Adjusts to your connection') + buttons + '</div>'
}

export function speedMenu(value: number) {
  return '<h3>Playback speed</h3><div class="choice">' + speeds.map(speed =>
    option(speed === 1 ? '1×  Normal' : speed + '×','rate-' + speed,speed === value)).join('') + '</div>'
}

export function episodeMenu(t: Title, ep: Episode, season: number, auto: boolean) {
  return `<div class="list-heading"><h3>${esc(t.title)}</h3>${seasonPicker(t,season)}</div>
    <div class="ep-rows">${episodeRows(t,season,ep)}</div>
    <button data-do="auto" class="autoplay" role="switch" aria-checked="${auto}">Autoplay next episode<span></span></button>`
}

export function shortcutMenu(online: boolean) {
  const keys = [
    ['Play or pause', 'Space'], ['Skip 10 seconds', '← / →'], ['Volume', '↑ / ↓'],
    ['Mute', 'M'], ['Subtitles', 'C'], ['Full screen', 'F'], ['Episodes', 'E'],
    [online ? 'Audio & servers' : 'Audio','A'], ['Dialogue boost','B'],
    ['Video quality','Q'],
    ['Next episode', 'N'], ['Open file', 'Ctrl O'], ['Go back', 'Esc'],
  ]
  return '<h3>Keyboard shortcuts</h3>' + keys.map(([label,key]) =>
    '<div class="key-row">' + label + '<kbd>' + key + '</kbd></div>').join('')
}
