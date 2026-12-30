import { read, save } from './utils.ts'
import { episodeAt, firstEpisode, nextEpisode, titleKey, type Episode, type Title, type RemoteTitle } from './catalog.ts'

interface Position { elapsed: number, duration: number, updated: number, complete?: boolean }
type Viewing = Record<string, Position>

export function positionKey(t: Title, ep?: Episode) {
  const id = titleKey(t)
  return ep ? id + ':' + ep.season + ':' + ep.number : id
}

const positions: Viewing = read('positions', {})
const current: Record<string, string> = read('current', {})
const saved = new Set(read<string[]>('list', []))
const cards: Record<string,RemoteTitle> = read('cards', {})
export const getPosition = (t: Title, ep?: Episode) => positions[positionKey(t, ep)]
export const inProgress = (t: Title) => positions[current[titleKey(t)]]
export const inList = (t: Title) => saved.has(titleKey(t))
export const storedCards = () => Object.values(cards).filter(t =>
  Number.isSafeInteger(t?.id) && (t.type === 'movie' || t.type === 'tv') && (inList(t) || inProgress(t)))

// Store only the metadata needed to draw a saved card. Streams and captions expire.
function syncCard(t: Title) {
  if (t.local) return
  const key = titleKey(t)
  if (inList(t) || inProgress(t)) {
    if (cards[key]) return
    const { id, type, title, genre, year, poster, backdrop, summary, rating, runtime, original_language } = t
    cards[key] = { id, type, title, genre, year, poster, backdrop, summary, rating, runtime, original_language }
  } else delete cards[key]
  save('cards',cards)
}

export function toggleList(t: Title) {
  const key = titleKey(t)
  if (saved.has(key)) saved.delete(key)
  else saved.add(key)
  save('list', [...saved])
  syncCard(t)
  return inList(t)
}

export function resumeEpisode(t: Title) {
  if (t.type !== 'tv') return
  const id = titleKey(t)
  const match = current[id]?.slice(id.length).match(/^:(\d+):(\d+)$/)
  if (match) {
    const episode = episodeAt(t,Number(match[1]),Number(match[2]))
    if (episode) return episode
  }
  return firstEpisode(t)
}

export function setPosition(t: Title, ep: Episode | undefined, seconds: number, duration: number, complete = false) {
  if (t.local && t.stream) return
  if (!(duration > 0) || !Number.isFinite(duration) || !Number.isFinite(seconds)) return
  const id = titleKey(t)
  const key = positionKey(t, ep)
  const now = Date.now()
  positions[key] = { elapsed: seconds, duration, updated: now, complete }
  const next = complete && nextEpisode(t, ep)
  if (next) {
    const k = positionKey(t, next)
    if (!positions[k] || positions[k].complete) positions[k] = { elapsed: 0, duration: 0, updated: now }
    else positions[k].updated = now
    current[id] = k
  } else if (complete) delete current[id]
  else current[id] = key
  save('positions', positions)
  save('current', current)
  syncCard(t)
}

export function forget(t: Title) {
  const key = titleKey(t)
  delete current[key]
  for (const id of Object.keys(positions)) {
    if (id === key || (id.startsWith(key + ':') && /^:\d+:\d+$/.test(id.slice(key.length)))) delete positions[id]
  }
  save('current', current)
  save('positions', positions)
  syncCard(t)
}
