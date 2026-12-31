import { clamp, required } from './utils.ts'

// Only use space outside the decoded frame. Bars encoded into the movie
// itself can contain subtitles or change mid-scene, so never count them.
function measure(stage: HTMLElement, video: HTMLVideoElement, dock: HTMLElement, count: number) {
  const w = stage.clientWidth, h = stage.clientHeight
  if (!w || !h || !video.videoWidth || !video.videoHeight) return
  const style = getComputedStyle(dock)
  const safe = (edge: string) => parseFloat(style.getPropertyValue('--safe-' + edge)) || 0
  const top = safe('top'), bottom = safe('bottom'), left = safe('left'), right = safe('right')
  const ratio = video.videoWidth / video.videoHeight
  const spare = h - w / ratio
  if (spare < 0 && w > h) {
    // Landscape phones often have side bars instead. Leave room vertically
    // for the call buttons, player controls and captions, even with a notch.
    const bars = w - h * ratio
    const padding = bars - left - right < 72 ? 4 : 6
    const space = Math.floor(bars - left - right) - padding * 2
    const start = top + 108, end = h - bottom - 100
    const gaps = (count - 1) * 8
    const limit = Math.floor((end - start - gaps) / count)
    const tile = Math.min(space,Math.round(clamp(w * .14,64,152)),Math.floor(limit * 1.5))
    const height = Math.min(limit,Math.max(42,Math.round(tile * .8)))
    if (tile < 44 || height < 42) return
    const before = dock.dataset.side === 'left'
    const gap = Math.max(bars / 2,(before ? left : right) + tile + padding * 2)
    const center = gap - tile / 2 - padding
    const y = start + Math.floor((end - start - count * height - gaps) / 2)
    const shift = (gap - bars / 2) * (before ? 1 : -1)
    return {tile,height,y,x:(before ? center : w - center)+'px',offset:0,beside:false,
      position:(50 + 100 * shift / bars)+'% 50%',dx:shift,dy:0,column:true}
  }
  const sides = Math.max(left,right)
  const available = Math.floor(spare - top - bottom) - 16
  const width = Math.floor((w - 2 * sides - 16 - 8 * (count - 1)) / count)
  const height = Math.min(available,Math.round(clamp(h * .1,56,132)),Math.floor(width * .8))
  if (height < 56 || width < 72) return
  const tile = Math.min(width,Math.round(height * 1.6))
  const filmTop = Math.max(spare / 2,top + height + 16)
  const y = Math.floor(filmTop - height - 8)
  // On tall screens the regular controls already fit above the cameras.
  const offset = y - top >= 160 ? 0 : y + height + 4
  const margin = (w - tile * count - 8 * (count - 1)) / 2 - sides
  return {tile,height,y,x:'50%',offset,beside:margin >= 180,
    position:'50% '+(100 * filmTop / spare)+'%',dx:0,dy:filmTop - spare / 2,column:false}
}

export function cameraPin(player: HTMLDialogElement, dock: HTMLElement, views: HTMLElement, button: HTMLButtonElement) {
  const text = required('span',button)
  const note = document.createElement('small')
  const motion = matchMedia('(prefers-reduced-motion: no-preference)')
  let wanted = false
  let pinnedStage: HTMLElement | undefined

  // Keep the original video elements and tracks. In the player the row
  // sits outside the draggable dock so dragging the mic cannot move it.
  function move(parent: HTMLElement) {
    if (views.parentElement === parent) return
    const before = parent === dock ? required('[data-call="return"]',dock) : null
    if (parent.moveBefore && parent.isConnected === views.isConnected) parent.moveBefore(views,before)
    else parent.insertBefore(views,before)
    for (const v of views.querySelectorAll('video')) if (v.paused) void v.play().catch(() => {})
  }

  function layout() {
    const stage = player.open && !dock.hidden ? dock.closest<HTMLElement>('.player-stage') : null
    const video = stage?.querySelector<HTMLVideoElement>('.picture video')
    const count = views.childElementCount
    button.hidden = !video || !count
    if (button.hidden && !pinnedStage && views.parentElement === dock) return
    const fill = video && getComputedStyle(video).objectFit === 'cover'
    const row = stage && video && count && !fill ? measure(stage,video,dock,count) : undefined
    button.disabled = !wanted && !row
    const name = wanted ? 'Unpin cameras' : row?.column ? 'Pin beside movie' : 'Pin above movie'
    const hint = row ? '' : fill ? 'Switch to Fit to pin' : 'Needs more space around the movie'
    if (button.title !== (hint || name) || button.getAttribute('aria-pressed') !== String(wanted)) {
      text.textContent = name
      if (hint) {
        note.textContent = hint
        text.append(note)
      }
      button.setAttribute('aria-label',hint ? name + '. ' + hint : name)
      button.title = hint || name
      button.setAttribute('aria-pressed',String(wanted))
    }

    const target = wanted && row && !dock.dataset.tucked ? stage : null
    if (pinnedStage && pinnedStage !== target) {
      pinnedStage.style.removeProperty('--film-position')
      pinnedStage.style.removeProperty('--call-offset')
      pinnedStage.style.removeProperty('--call-beside')
      pinnedStage.style.removeProperty('--call-left')
      pinnedStage.style.removeProperty('--call-right')
      pinnedStage = undefined
    }
    if (!target || !row) {
      move(dock)
      return row
    }
    pinnedStage = target
    target.style.setProperty('--film-position',row.position)
    target.style.setProperty('--call-offset',row.offset + 'px')
    target.style.setProperty('--call-beside',(row.beside ? row.offset : 0) + 'px')
    target.style.setProperty('--call-left',Math.max(0,row.dx * 2) + 'px')
    target.style.setProperty('--call-right',Math.max(0,-row.dx * 2) + 'px')
    views.classList.toggle('column',row.column)
    views.style.setProperty('--tile-center',row.x)
    views.style.setProperty('--tile-width',row.tile + 'px')
    views.style.setProperty('--tile-height',row.height + 'px')
    views.style.setProperty('--tile-top',row.y + 'px')
    move(target)
    return row
  }

  // The stage can change between movies and the decoder can change
  // dimensions without a window resize, including during adaptive playback.
  new ResizeObserver(layout).observe(player)
  new MutationObserver(layout).observe(dock,{attributes:true,attributeFilter:['data-tucked','data-side']})
  for (const name of ['loadedmetadata','resize','emptied']) player.addEventListener(name,event => {
    if ((event.target as Element).matches('.picture video')) layout()
  },true)
  let mode = ''
  new MutationObserver(() => {
    const next = ['fill','sideways','is-fullscreen'].filter(k => player.classList.contains(k)).join(' ')
    if (mode !== next) { mode = next; layout() }
  }).observe(player,{attributes:true,attributeFilter:['class']})

  return {
    update(active: boolean) {
      if (!active) wanted = false
      layout()
    },
    toggle() {
      wanted = !wanted
      const row = layout()
      if (row && motion.matches) {
        const easing = getComputedStyle(dock).getPropertyValue('--ease-out').trim()
        const timing = {duration:220,easing}
        // Slide the cameras along with the visible edge of the frame.
        const from = wanted ? -row.dx+'px '+(-row.dy)+'px' : '0 -6px'
        views.animate([{translate:from},{translate:'0 0'}],timing)
        if (row.dx || row.dy) {
          const frames = [{objectPosition:'50% 50%'},{objectPosition:row.position}]
          if (!wanted) frames.reverse()
          for (const el of player.querySelectorAll('.picture video,.picture .enhanced')) el.animate(frames,timing)
        }
      }
    },
  }
}
