import type { StreamLink } from './stream-link.ts'

export type MediaType = 'movie' | 'tv'

export interface Episode {
  season: number
  number: number
  title: string
  summary?: string
  still?: string
  minutes?: number
  file?: File
}

export interface Season { n: number, episodes: number, name: string }
interface Metadata {
  title: string
  type: MediaType
  year?: string
  genre: string
  rating?: number
  runtime?: number
  summary: string
  poster?: string
  backdrop?: string
  original_language?: string
  seasons?: Season[]
  episodes?: Episode[]
  file?: File
  thumbnail?: string
}
export interface RemoteTitle extends Metadata {
  id: number
  local?: false
  detailed?: boolean
  loadedSeasons?: Set<number>
}
export interface LocalTitle extends Metadata {
  id: string
  local: true
  stream?: StreamLink
}
export type Title = LocalTitle | RemoteTitle

// Local identifiers already start with movie/ or series/. Preserve earlier file history.
export const titleKey = (t: Title) => t.local ? t.id : t.type + ':' + t.id
export const sameEpisode = (a?: Episode, b?: Episode) =>
  !!a && !!b && a.season === b.season && a.number === b.number

export function seasons(t: Title) {
  const values = t.seasons?.map(s => s.n) ?? []
  return [...new Set([...values, ...(t.episodes ?? []).map(ep => ep.season)])].sort((a,b) => a-b)
}
export function lengthLabel(t: Title) {
  if (t.type === 'tv') {
    const n = seasons(t).filter(n => n > 0).length
    return n ? n + ' Season' + (n === 1 ? '' : 's') : 'Series'
  }
  const m = t.runtime
  if (!m) return 'Movie'
  return [m >= 60 ? Math.floor(m/60) + 'h' : '', m % 60 ? m % 60 + 'm' : ''].filter(Boolean).join(' ')
}
export function epCode(e: Episode) {
  return 'S' + e.season + ':E' + e.number
}
export function line(t: Title, ep?: Episode) {
  return ep ? t.title + '  ·  ' + epCode(ep) + '  ' + ep.title : t.title
}
export function episodeAt(t: Title, season: number, number: number): Episode | undefined {
  return t.episodes?.find(e => e.season === season && e.number === number)
    ?? (t.type === 'tv' && !t.local ? { season, number, title: 'Episode ' + number } : undefined)
}
export function firstEpisode(t: Title) {
  if (t.local || t.type !== 'tv') return t.episodes?.[0]
  const ns = seasons(t)
  const season = ns.find(n => n > 0) ?? ns[0] ?? 1
  return t.episodes?.find(ep => ep.season === season) ?? episodeAt(t,season,1)
}

export function nextEpisode(t: Title, ep?: Episode) {
  if (!ep || t.type !== 'tv') return
  const loaded = t.episodes ?? []
  if (t.local) {
    const i = loaded.findIndex(item => sameEpisode(item, ep))
    return i >= 0 ? loaded[i+1] : undefined
  }
  const next = loaded.find(e => e.season === ep.season && e.number > ep.number)
  if (next) return next
  const season = t.seasons?.find(s => s.n === ep.season)
  if (!t.loadedSeasons?.has(ep.season) && season && ep.number < season.episodes)
    return episodeAt(t, ep.season, ep.number + 1)
  const n = seasons(t).find(n => n > ep.season)
  if (n !== undefined) return loaded.find(e => e.season === n) ?? episodeAt(t,n,1)
}

export function tmdb(path: string | undefined, size: 'w342' | 'w500' | 'w780' | 'w1280' | 'original') {
  return path && /^\/[\w.-]+$/.test(path) ? 'https://image.tmdb.org/t/p/' + size + path : ''
}
