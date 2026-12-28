export const esc = (value: string) => value.replace(/[<>&"']/g, (char) => ({
  '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;'
})[char]!)

export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))
export const twoDigits = (n: number) => String(n).padStart(2, '0')

export function clock(time: number) {
  const seconds = Number.isFinite(time) ? Math.max(0, Math.floor(time)) : 0
  const h = Math.floor(seconds / 3600)
  const m = Math.floor(seconds / 60) % 60
  return (h ? h + ':' + twoDigits(m) : m) + ':' + twoDigits(seconds % 60)
}

export function spoken(time: number) {
  const t = Math.max(0, Math.floor(time))
  return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].flatMap((n, i) => {
    if (!n && (t || i !== 2)) return []
    return [n + ' ' + ['hour','minute','second'][i] + (n === 1 ? '' : 's')]
  }).join(', ')
}

export function required<T extends Element = HTMLElement>(selector: string, root: ParentNode = document) {
  const el = root.querySelector<T>(selector)
  if (!el) throw Error('Missing ' + selector)
  return el
}

export function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem('vesper.' + key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}

export function save(key: string, value: unknown) {
  try {
    localStorage.setItem('vesper.' + key, JSON.stringify(value))
  } catch { /* File URLs and private browsing may not allow persistent storage. */ }
}
