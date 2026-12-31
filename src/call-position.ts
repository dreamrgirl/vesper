import { clamp, required } from './utils.ts'

// Keep the drag anchored to the contact point. Write only the transform
// during a drag, then store a relative position so rotation keeps it in view.
export function callPosition(dock: HTMLElement, panel: HTMLElement, room: HTMLDialogElement, closeMenu: () => void) {
  const arrow = required<HTMLButtonElement>('[data-call="expand"]',dock)
  const motion = matchMedia('(prefers-reduced-motion: no-preference)')
  let location: {x:number, y:number} | undefined
  let tucked: 'right'|'left'|undefined
  let restoreDefault = false
  let gesture: {id:number, x:number, y:number, rect:DOMRect, rotated:boolean, moved:boolean, source:HTMLElement} | undefined
  let idle = 0, ignoreClick = 0
  let snap: Animation | undefined
  const available = () => dock.isConnected && !dock.hidden && !room.open && dock.classList.contains('joined')

  // In a portrait-only webview the player, including this dock, is rotated
  // clockwise. Convert screen measurements back to the player's axes.
  const sideways = () => !!dock.closest('#player.sideways')
  const viewport = () => sideways() ? {width:innerHeight,height:innerWidth} : {width:innerWidth,height:innerHeight}
  function bounds() {
    const r = dock.getBoundingClientRect()
    return sideways() ? new DOMRect(r.top,innerWidth-r.right,r.height,r.width) : r
  }

  function activity() {
    clearTimeout(idle)
    dock.classList.remove('faded')
    if (!available() || tucked) return
    idle = window.setTimeout(() => {
      if (available() && !gesture && panel.hidden && !dock.classList.contains('pressing')) dock.classList.add('faded')
    },10000)
  }

  function limits() {
    const view = viewport()
    const style = getComputedStyle(dock)
    const inset = (key: string) => parseFloat(style.getPropertyValue('--safe-'+key)) || 0
    const left = 6 + inset('left'), top = 6 + inset('top')
    const right = Math.max(left,view.width - dock.offsetWidth - 6 - inset('right'))
    const bottom = Math.max(top,view.height - dock.offsetHeight - 6 - inset('bottom'))
    return {left,top,right,bottom}
  }

  function translate(x: number, y: number) {
    dock.style.transform = 'translate3d('+Math.round(x)+'px,'+Math.round(y)+'px,0)'
  }

  function menu() {
    if (panel.hidden) return
    if (room.open) { panel.removeAttribute('style'); return }
    const rect = bounds()
    const view = viewport()
    const above = rect.top - 14, below = view.height - rect.bottom - 14
    const left = rect.left, right = view.width - rect.right
    const width = panel.offsetWidth
    const beside = Math.max(above,below) < 220 && Math.max(left,right) > width + 20
    const x = beside ? (right > left ? rect.width + 8 : -width - 8) :
      clamp(rect.right - width,10,Math.max(10,view.width - width - 10)) - rect.left
    const up = above > below && below < 310
    panel.style.maxHeight = Math.max(110,beside ? view.height - 20 : up ? above : below)+'px'
    const y = beside ? clamp(rect.top,10,Math.max(10,view.height - panel.offsetHeight - 10)) - rect.top :
      up ? -panel.offsetHeight - 8 : rect.height + 8
    panel.style.left = x+'px'
    panel.style.top = y+'px'
  }

  function layout() {
    if (gesture?.moved) return
    const floating = available() && location
    dock.classList.toggle('placed',!!floating)
    if (tucked && floating) dock.dataset.tucked = tucked
    else delete dock.dataset.tucked
    if (floating) {
      const {left,top,right,bottom} = limits()
      translate(left + floating.x * (right-left),top + floating.y * (bottom-top))
    } else dock.style.removeProperty('transform')
    if (!panel.hidden) menu()
  }

  function reset() {
    gesture = location = tucked = undefined
    snap?.cancel()
    clearTimeout(idle)
    dock.classList.remove('placed','dragging','faded')
    delete dock.dataset.tucked
    dock.style.removeProperty('transform')
  }

  function settle(before: DOMRect) {
    snap?.cancel()
    layout()
    const after = bounds()
    if (motion.matches && (before.width !== after.width || before.height !== after.height ||
        Math.abs(before.left-after.left) > 1 || Math.abs(before.top-after.top) > 1)) {
      const from = 'translate3d(' + (before.left + (before.width-after.width)/2) + 'px,' +
        (before.top + (before.height-after.height)/2) + 'px,0)'
      const easing = getComputedStyle(dock).getPropertyValue('--ease-out').trim()
      snap = dock.animate([{transform:from,opacity:.65},{transform:dock.style.transform,opacity:1}],{duration:200,easing})
    }
    activity()
  }

  function tuck(side?: 'left'|'right') {
    if (!available()) return
    const before = bounds()
    const view = viewport()
    closeMenu()
    // Hiding the default controls from the menu isn't a drag. Restore their
    // responsive anchor so a rotation doesn't leave them over Fit or Back.
    restoreDefault = !side && !location
    tucked = side ?? (before.left + before.width/2 < view.width/2 ? 'left' : 'right')
    location = {x:tucked === 'left' ? 0 : 1,y:clamp((before.top + before.height/2) / view.height,0,1)}
    settle(before)
  }

  function expand() {
    if (!tucked || !available()) return
    const before = bounds()
    tucked = undefined
    if (restoreDefault) {
      location = undefined
      snap?.cancel()
      layout()
      activity()
      return
    }
    settle(before)
  }

  dock.addEventListener('pointerdown',e => {
    ignoreClick = 0
    activity()
    const element = e.target as HTMLElement
    if (!available() || tucked || gesture || !e.isPrimary || e.button || !panel.hidden ||
        !element.closest('.call-cameras,[data-call="camera"],[data-call="modes"]')) return
    const source = element.closest<HTMLElement>('button,.call-cameras')!
    gesture = {id:e.pointerId,x:e.clientX,y:e.clientY,rect:bounds(),rotated:sideways(),moved:false,source}
    source.setPointerCapture(e.pointerId)
  })
  dock.addEventListener('pointermove',e => {
    if (gesture?.id !== e.pointerId) { if (!gesture) activity(); return }
    const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y
    if (!gesture.moved) {
      if (dx*dx + dy*dy < 25) return
      gesture.moved = true
      snap?.cancel()
      closeMenu()
      dock.classList.add('placed','dragging')
    }
    translate(gesture.rect.left + (gesture.rotated ? dy : dx),gesture.rect.top + (gesture.rotated ? -dx : dy))
  })

  function finish(e?: PointerEvent) {
    if (!gesture || e && e.pointerId !== gesture.id) return
    const {moved,source,x,y} = gesture
    gesture = undefined
    dock.classList.remove('dragging')
    if (!available()) return
    if (!moved) {
      if (e?.type === 'pointerup' && e.pointerType === 'touch' && source instanceof HTMLButtonElement &&
          Math.hypot(e.clientX-x,e.clientY-y) < 5) {
        // A previous drag can suppress the next synthesized click. Only
        // activate the original button and ignore its compatibility click.
        ignoreClick = performance.now() + 400
        source.click()
      }
      activity()
      return
    }
    ignoreClick = performance.now() + 400
    const rect = bounds()
    if (e?.type === 'pointerup') {
      const at = sideways() ? e.clientY : e.clientX
      const {width} = viewport()
      if (at < 16 || rect.left < -20) { tuck('left'); return }
      if (at > width - 16 || rect.right > width + 20) { tuck('right'); return }
    }
    const {left,right,top,bottom} = limits()
    location = {x:clamp((rect.left-left)/Math.max(1,right-left),0,1),
      y:clamp((rect.top-top)/Math.max(1,bottom-top),0,1)}
    settle(rect)
  }
  window.addEventListener('pointerup',finish,true)
  window.addEventListener('pointercancel',finish,true)
  dock.addEventListener('lostpointercapture',finish)
  window.addEventListener('blur',() => finish())
  dock.addEventListener('click',e => {
    if (e.detail && performance.now() < ignoreClick) {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  },true)
  dock.addEventListener('focusin',activity)
  dock.addEventListener('keydown',activity)
  dock.addEventListener('pointerup',activity)
  // Some mobile browsers suppress the compatibility click immediately
  // after dragging. Expand on a real release inside the remaining tab.
  arrow.addEventListener('pointerup',e => {
    if (e.pointerType === 'mouse' || !e.isPrimary || !tucked) return
    const rect = arrow.getBoundingClientRect()
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) return
    ignoreClick = performance.now() + 400
    expand()
  })
  arrow.addEventListener('pointerenter',e => {
    if (e.pointerType === 'mouse' && !e.buttons && performance.now() > ignoreClick) expand()
  })
  window.addEventListener('resize',layout)
  new ResizeObserver(() => { if (dock.isConnected) layout() }).observe(dock)
  // Turning the phone can replace inline rotation with physical landscape
  // while the player keeps exactly the same size. Its axes still change.
  const player = required('#player')
  let rotated = false
  new MutationObserver(() => {
    const next = player.classList.contains('sideways')
    if (next === rotated) return
    rotated = next
    if (player.contains(dock)) layout()
  }).observe(player,{attributes:true,attributeFilter:['class']})
  return { get placed() { return !!location && available() }, reset, layout, menu, tuck, expand, activity }
}
