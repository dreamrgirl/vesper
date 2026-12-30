import { logo, icon } from './icons.ts'
import { required } from './utils.ts'

export function entrance(onEnter: () => void, confirm?: () => boolean) {
  const gate = required('#entrance')
  const button = required<HTMLButtonElement>('#enter')
  const light = required<HTMLCanvasElement>('#light')
  const context = light.getContext('2d')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  required('.entry-brand').innerHTML = logo
  required('span', button).insertAdjacentHTML('afterbegin', icon('play'))
  const sparks = Array.from({length: 180}, () => ({
    angle: Math.random() * 2 * Math.PI, distance: Math.random(),
    size: .45 + Math.random() ** 3 * 1.4, phase: Math.random() * 12,
  }))
  let playing = false, frame = 0, last = -100, w = 0, h = 0
  function resize() {
    const scale = Math.min(window.devicePixelRatio, 1.25, 1560 / innerWidth, 1080 / innerHeight)
    w = light.width = Math.round(light.clientWidth * scale)
    h = light.height = Math.round(light.clientHeight * scale)
    draw(0)
  }
  function draw(ms: number) {
    if (!context) return
    const t = ms / 1000
    context.clearRect(0,0,w,h)
    const cx = w / 2, cy = h / 2
    const size = Math.max(420, Math.min(w, h * 1.95))
    for (const p of sparks) {
      const d = .055 + ((p.distance + t * .009) % 1) * .47
      const x = cx + Math.cos(p.angle) * size * d
      const y = cy + Math.sin(p.angle) * size * d * .45 + 5 * Math.sin(p.phase + t * .6)
      const alpha = (1 - d * 1.87) * (.5 + Math.sin(p.phase + t * .65) * .32)
      if (alpha < 0.025) continue
      context.fillStyle = 'rgba(255, ' + (40 + 45 * p.size) + ', 47, ' + alpha + ')'
      context.beginPath()
      context.arc(x,y,p.size * Math.min(1.5, devicePixelRatio),0,Math.PI * 2)
      context.fill()
    }
  }
  function step(now: number) {
    if (playing || reduced.matches) return
    if (now - last > 48) { last = now; draw(now) }
    frame = requestAnimationFrame(step)
  }
  function motion() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(step)
  }
  function key(e: KeyboardEvent) {
    if (e.isComposing || e.defaultPrevented || (e.target as Element)?.closest?.('#viewer-change')) return
    if ((e.key === 'Enter' || e.key === ' ' && !(e.target instanceof HTMLInputElement)) && !e.repeat) {
      e.preventDefault()
      enter()
    }
  }
  function enter() {
    if (playing || confirm && !confirm()) return false
    playing = true
    cancelAnimationFrame(frame)
    window.removeEventListener('resize', resize)
    reduced.removeEventListener('change', motion)
    document.removeEventListener('keydown', key)
    gate.classList.add('leaving')
    button.disabled = true
    const scale = 1.1 * Math.hypot(innerWidth, innerHeight) / button.offsetHeight
    button.style.setProperty('--zoom', String(scale))
    function reveal() {
      gate.remove()
      document.body.classList.remove('starting')
      required('#app').inert = false
      onEnter()
    }
    if (reduced.matches) reveal()
    else window.setTimeout(reveal, 510)
    return true
  }
  window.addEventListener('resize', resize)
  reduced.addEventListener('change', motion)
  document.addEventListener('keydown', key)
  button.addEventListener('click', enter)
  resize()
  motion()
  return enter
}
