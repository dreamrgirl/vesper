import { PartyCall, type Camera } from './call.ts'
import type { Party, PartyEvent } from './party.ts'
import { icon, type Icon } from './icons.ts'
import { clamp, read, required, save } from './utils.ts'
import { callPosition } from './call-position.ts'
import { cameraPin } from './call-pin.ts'

const button = (action: string, label: string, glyph?: Icon, text = '') =>
  '<button type="button" data-call="'+action+'" aria-label="'+label+'" title="'+label+'">'+
    (glyph ? icon(glyph) : '') + (text ? '<span>'+text+'</span>' : '') + '</button>'

const template = `
  <div class="call-heading"><strong>Voice &amp; video</strong><span role="status"></span></div>
  ${button('expand','Show call controls','left')}
  <div class="call-cameras" hidden></div>
  ${button('return','Back to video','play','Back to video')}
  <div class="call-controls">
    ${button('join','Join call','audio','Join call')}
    <div class="call-bar" hidden>
      ${button('camera','Turn camera on','cameraOff')}
      <div class="call-mic">
        ${button('mic','Unmute microphone','micOff')}
        ${button('modes','Microphone mode','down')}
      </div>
    </div>
  </div>
  <div class="call-panel" hidden>
    <div data-view="join">
      <strong>Join the call</strong>
      <p>Only people in this room can join. Direct calls can share your IP address with them.</p>
      ${button('with-mic','Join with microphone','mic','Join with microphone')}
      ${button('listen','Listen only','audio','Listen only')}
      <p class="call-route"></p>
    </div>
    <div data-view="modes">
      <strong>Microphone</strong>
      ${button('hold','Push to talk','micOff','Push to talk')}
      ${button('open','Full mic','mic','Full mic')}
      <button type="button" data-call="steady" aria-label="Steady audio" aria-describedby="steady-note" aria-pressed="false">
        ${icon('audio')}<span>Steady audio<small id="steady-note">Keeps the mic ready after first use. Mute sends silence. Call audio may stay on.</small></span>
      </button>
      ${button('pin','Pin above movie','pin','Pin above movie')}
      ${button('settings','Call settings','sliders','Camera appearance')}
      ${button('tuck','Hide at edge','tuck','Hide at edge')}
      ${button('leave','Leave call','callEnd','Leave call')}
    </div>
    <div data-view="settings">
      <strong>Call settings</strong>
      <small class="call-state"></small>
      <div class="call-setting">
        <span>Corner</span><div>${button('left','Left corner',undefined,'Left')}${button('right','Right corner',undefined,'Right')}</div>
      </div>
      <div class="call-setting">
        <span>Frame</span><div class="call-swatches">${button('clear','Clear frame')}${button('light','Light frame')}${button('dark','Dark frame')}</div>
      </div>
      <label class="call-opacity">Camera opacity <output></output><input aria-label="Camera opacity" type="range" min="40" max="100" step="5"></label>
    </div>
    ${button('close','Close call menu','close')}
  </div>
  <div class="call-alert" role="status" hidden>
    <span></span>
    ${button('retry','Reconnect call',undefined,'Retry')}
    ${button('hear','Play call audio',undefined,'Listen')}
    ${button('dismiss','Dismiss call message','close')}
  </div>`

function label(el: HTMLButtonElement, text: string, glyph: Icon) {
  if (el.title === text) return
  el.title = text
  el.setAttribute('aria-label',text)
  el.innerHTML = icon(glyph)
}

function cameraView({seat,track,local}: Camera) {
  const tile = document.createElement('div')
  tile.className = 'call-face'
  tile.dataset.seat = String(seat)
  const name = local ? 'You' : seat === 0 ? 'Host' : 'Guest ' + seat
  if (local) tile.classList.add('local')
  const video = document.createElement('video')
  video.muted = video.defaultMuted = video.autoplay = video.playsInline = true
  video.disablePictureInPicture = true
  video.setAttribute('aria-label',name + ' camera')
  video.addEventListener('playing',() => tile.classList.add('show'),{once:true})
  video.srcObject = new MediaStream([track])
  const caption = document.createElement('span')
  caption.textContent = name
  tile.append(video,caption)
  return {tile,video,track}
}

export function callControls(party: Party, room: HTMLDialogElement, player: HTMLDialogElement, returnToFilm: () => void) {
  const slot = required('#party-call-slot')
  const details = required<HTMLDialogElement>('#details')
  const dock = document.createElement('aside')
  dock.className = 'call-dock'
  dock.hidden = true
  dock.setAttribute('aria-label','Party call')
  dock.innerHTML = template
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => required<T>(selector,dock)
  const control = (name: string) => find<HTMLButtonElement>('[data-call="'+name+'"]')
  const panel = find('.call-panel')
  const bar = find('.call-bar')
  const views = find('.call-cameras')
  const mic = control('mic'), camera = control('camera')
  const alert = find('.call-alert')
  const faces = new Map<number,ReturnType<typeof cameraView>>()
  const opacity = find<HTMLInputElement>('.call-opacity input')
  const call = new PartyCall(party,render)
  const motion = matchMedia('(prefers-reduced-motion: no-preference)')
  let side = read<string>('call.side','right') === 'left' ? 'left' : 'right'
  let frame = String(read('call.frame','dark'))
  if (!['dark','light','clear'].includes(frame)) frame = 'dark'
  opacity.value = String(clamp(Number(read('call.opacity',100)) || 100,40,100))
  let panelName = '', heldKey = '', pointer: number | undefined
  let moving: Animation | undefined
  let lastBounds: DOMRect | undefined
  const position = callPosition(dock,panel,room,() => {
    moving?.cancel()
    show()
  })
  const pin = cameraPin(player,dock,views,control('pin'))

  function style() {
    dock.dataset.side = side
    views.dataset.frame = frame
    views.style.setProperty('--camera-opacity',String(opacity.valueAsNumber / 100))
    find('output').textContent = opacity.value + '%'
    for (const value of ['left','right','dark','clear','light'])
      control(value).setAttribute('aria-pressed',String(side === value || frame === value))
  }
  style()

  function show(name = '') {
    panelName = name
    panel.hidden = !name
    for (const view of panel.querySelectorAll<HTMLElement>('[data-view]')) view.hidden = view.dataset.view !== name
    for (const item of ['modes','settings','join']) control(item).setAttribute('aria-expanded',String(item === name))
    if (name && room.open) panel.scrollIntoView({block:'nearest'})
    if (name) position.menu()
  }

  function previews() {
    const cameras = call.cameras
    for (const [seat,view] of faces) {
      if (cameras.some(c => c.seat === seat && c.track === view.track)) continue
      view.video.srcObject = null
      view.tile.remove()
      faces.delete(seat)
    }
    for (const camera of cameras) {
      if (faces.has(camera.seat)) continue
      const view = cameraView(camera)
      faces.set(camera.seat,view)
      views.append(view.tile)
      void view.video.play().catch(() => {})
    }
    views.hidden = !faces.size
    views.classList.toggle('group',faces.size > 2)
    pin.update(call.active)
  }

  function render() {
    dock.hidden = !party.code || !party.calls
    if (dock.hidden) {
      previews()
      show()
      return
    }
    const state = !party.connected ? 'Reconnecting…' : !call.available ? 'Calls unavailable on this device' :
      !call.active ? (call.count ? call.count + ' in call' : 'Camera starts off') :
      call.trouble ? 'Connection problem' : call.count < 2 ? 'Waiting for others' :
      call.listeners < call.count - 1 ? 'Connecting…' : (call.listeners + 1) + ' in call'
    find('.call-heading span').textContent = state
    control('return').hidden = room.open || player.open || !party.guest || !party.clock.media
    find('.call-state').textContent = state
    const joining = call.active && !dock.classList.contains('joined')
    dock.classList.toggle('joined',call.active)
    dock.classList.toggle('sharing',call.talking || call.cameraOn)
    if (joining) position.activity()
    bar.hidden = !call.active
    const join = control('join')
    join.hidden = call.active || !call.available
    join.disabled = !party.connected
    find('[data-call="join"] span').textContent = call.count ? 'Join call · ' + call.count : 'Join call'
    find('[data-call="with-mic"] span').textContent = call.mode === 'hold' ? 'Join with push to talk' : 'Join with full mic'
    const route = find('.call-route')
    control('listen').hidden = call.mode === 'hold'
    route.textContent = call.mode === 'hold'
      ? 'The mic opens only while you hold it. Wait for green before speaking.'
      : 'Listen only keeps the mic off. Using the mic can change your device’s volume.'
    const message = call.error || (call.blocked ? 'Tap to hear the call.' :
      call.trouble ? 'Call can’t connect. This network may need a relay.' : '')
    alert.hidden = !message
    find('.call-alert > span').textContent = message
    control('hear').hidden = !call.blocked || !!call.error
    control('retry').hidden = !call.trouble || !!call.error || call.blocked
    control('dismiss').hidden = !call.error
    if (!call.active) { previews(); return }
    const hold = call.mode === 'hold'
    const action = hold ? call.talking ? 'Talking · Release to mute' : 'Hold to talk (V)' :
      call.talking ? 'Mute microphone' : 'Unmute microphone'
    label(mic,call.microphonePending ? 'Waiting for microphone' : action,hold ? 'holdMic' : call.talking ? 'mic' : 'micOff')
    mic.dataset.mode = call.mode
    mic.setAttribute('aria-pressed',String(call.talking))
    control('steady').setAttribute('aria-pressed',String(call.steadyAudio))
    camera.setAttribute('aria-pressed',String(call.cameraOn))
    camera.disabled = call.cameraPending || !party.connected
    label(camera,call.cameraPending ? 'Waiting for camera' : call.cameraOn ? 'Turn camera off' : 'Turn camera on',call.cameraOn ? 'camera' : 'cameraOff')
    for (const mode of ['hold','open']) control(mode).setAttribute('aria-pressed',String(mode === call.mode))
    previews()
  }

  function release() {
    heldKey = ''
    pointer = undefined
    dock.classList.remove('pressing')
    call.release()
  }

  // Reparent the same tiles into the active modal/fullscreen layer. Audio
  // receivers and camera tracks live outside these screen transitions.
  function place() {
    const stage = player.open ? player.querySelector<HTMLElement>('.player-stage') : null
    const target = room.open ? slot : stage || (details.open ? details : document.body)
    if (!party.code || !party.calls) {
      pin.update(false)
      if (dock.isConnected) dock.remove()
      release()
      show()
      return
    }
    if (target !== dock.parentNode) {
      const before = dock.isConnected && dock.getClientRects().length ? dock.getBoundingClientRect() : lastBounds
      release()
      show()
      if (dock.isConnected && target.moveBefore) target.moveBefore(dock,null)
      else target.append(dock)
      for (const {video} of faces.values()) if (video.paused) void video.play().catch(() => {})
      moving?.cancel()
      position.layout()
      position.activity()
      if (motion.matches && call.active && before?.width && !dock.hidden && !position.placed) {
        const easing = getComputedStyle(dock).getPropertyValue('--ease-out').trim()
        // Fading or scaling a group of live videos can stall the compositor
        // just as the film starts. Keep the camera surfaces at full opacity.
        if (faces.size) {
          moving = dock.animate([{transform:'translateY(6px)'},{transform:'none'}],{duration:200,easing})
        } else {
          const after = dock.getBoundingClientRect()
          const dx = before.right - after.right, dy = before.top - after.top
          const local = Math.hypot(dx,dy) <= 140
          const from = local ? 'translate('+dx+'px,'+dy+'px)' : 'translateY(6px) scale(.97)'
          moving = dock.animate([{transform:from,opacity:local ? 1 : .4},{transform:'none',opacity:1}],{duration:200,easing})
        }
      }
    }
    call.setMovie(!!stage)
    render()
    if (!call.active) position.reset()
    if (call.active && dock.isConnected && !moving?.pending) lastBounds = dock.getBoundingClientRect()
  }

  const observer = new MutationObserver(place)
  for (const dialog of [room,player,details]) observer.observe(dialog,{attributes:true,attributeFilter:['open'],childList:dialog === details})

  dock.addEventListener('click',e => {
    e.stopPropagation()
    const action = (e.target as Element).closest<HTMLButtonElement>('button')?.dataset.call
    if (!action) return
    if (action === 'join' || action === 'modes' || action === 'settings') {
      show(panelName === action ? '' : action)
      return
    }
    if (action === 'expand') position.expand()
    else if (action === 'tuck') position.tuck()
    else if (action === 'pin') pin.toggle()
    else if (action === 'return') returnToFilm()
    else if (action === 'with-mic' || action === 'listen') call.join(action === 'with-mic')
    else if (action === 'leave') call.leave()
    else if (action === 'camera') call.toggleCamera()
    else if (action === 'mic') call.toggleMic()
    else if (action === 'steady') { call.toggleSteadyAudio(); return }
    else if (action === 'hold' || action === 'open') { release(); call.choose(action) }
    else if (action === 'hear') call.listen()
    else if (action === 'retry') call.retry()
    else if (action === 'dismiss') { call.error = ''; render() }
    else if (action === 'left' || action === 'right') {
      side = action
      save('call.side',side)
      position.reset()
      style()
      position.menu()
      position.activity()
      return
    } else if (['dark','clear','light'].includes(action)) {
      frame = action
      save('call.frame',frame)
      style()
      return
    }
    show()
  })
  dock.addEventListener('pointermove',e => e.stopPropagation())
  opacity.addEventListener('input',() => { style(); save('call.opacity',opacity.valueAsNumber) })
  document.addEventListener('pointerdown',e => {
    if (panelName && !dock.contains(e.target as Node)) show()
  },true)
  mic.addEventListener('contextmenu',e => e.preventDefault())
  mic.addEventListener('pointerdown',e => {
    if (e.button || !e.isPrimary || call.mode !== 'hold' || heldKey || pointer !== undefined) return
    show()
    pointer = e.pointerId
    mic.setPointerCapture(e.pointerId)
    dock.classList.add('pressing')
    call.hold()
  })
  mic.addEventListener('pointermove',e => {
    if (e.pointerId !== pointer) return
    const r = mic.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) release()
  })
  const lift = (e: PointerEvent) => { if (pointer === e.pointerId) release() }
  window.addEventListener('pointerup',lift,true)
  window.addEventListener('pointercancel',lift,true)
  mic.addEventListener('lostpointercapture',lift)
  window.addEventListener('blur',release)
  document.addEventListener('visibilitychange',() => { if (document.hidden) release() })
  document.addEventListener('keydown',e => {
    if (dock.hidden || !dock.isConnected || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return
    if (e.key === 'Escape' && panelName) {
      e.preventDefault()
      control(panelName === 'settings' ? 'modes' : panelName).focus({preventScroll:true})
      show()
      return
    }
    if (!call.active || call.mode !== 'hold' || !party.connected) return
    const target = e.target as HTMLElement
    if (target.matches('input,textarea,select,[contenteditable]') || (target !== mic && e.key.toLowerCase() !== 'v')) return
    if (!['v',' ','enter'].includes(e.key.toLowerCase())) return
    e.preventDefault()
    if (!e.repeat && !heldKey && pointer === undefined) {
      heldKey = e.code || e.key
      position.activity()
      call.hold()
    }
  },true)
  document.addEventListener('keyup',e => {
    if (heldKey && (e.code || e.key) === heldKey) { e.preventDefault(); release() }
  },true)
  return {
    get active() { return call.active },
    update(event?: PartyEvent) {
      if (event) call.update(event)
      if (!call.active) position.reset()
      if (event !== 'state') place()
      else if (!player.open) control('return').hidden = room.open || !party.guest || !party.clock.media
    },
  }
}
