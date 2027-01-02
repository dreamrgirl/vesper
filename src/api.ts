import type { Episode, MediaType, RemoteTitle, Season } from './catalog.ts'
import { read, save } from './utils.ts'
import { languageCode, languageName } from '../server/languages.mjs'
import { dashMetadata, hlsAudio } from '../server/audio.mjs'
import { trackSource } from './audio.ts'
import { directUrl } from './stream-link.ts'

type Json = Record<string,unknown>
const object = (v: unknown): Json => v && typeof v === 'object' ? v as Json : {}
const array = (v: unknown): unknown[] => Array.isArray(v) ? v : []
const string = (v: unknown) => typeof v === 'string' ? v.trim() : ''
const positive = (v: unknown) => Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : undefined
const developmentBase = 'http://localhost:8787'

export function normalizeBase(value: string) {
  const url = new URL(value.trim())
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash)
    throw Error('Use an HTTP or HTTPS URL without credentials or query parameters.')
  return url.href.replace(/\/+$/,'')
}

function validBase(value: string | undefined) {
  try { return value ? normalizeBase(value) : '' } catch { return '' }
}
export const apiDefault = validBase(import.meta.env?.VITE_API_BASE_URL) || developmentBase
const initialOverride = read('apiBase','')
export let apiBase = validBase(initialOverride) || apiDefault

// Older Windows builds prefilled the developer URL and saved it even when
// only another field changed. Only that exact, unconfirmed override can migrate.
const legacyLocal = globalThis.location?.origin === 'https://vesper.localhost' &&
  apiDefault.startsWith('https://') && apiBase === developmentBase && !read('localApiChosen',false)

// A PC can resolve video locally while its party uses the web service.
export const partyDefault = import.meta.env?.VITE_PARTY_BASE_URL || validBase(import.meta.env?.VITE_API_BASE_URL) || apiBase
export const partyOverride = read('partyBase','')
function partyEndpoint() {
  for (const value of [partyOverride,partyDefault]) {
    if (value) try { return normalizeBase(value) } catch { /* Use the next endpoint. */ }
  }
  return apiBase
}
export const partyBase = partyEndpoint()

export function setBase(value: string, partyValue = '') {
  const selected = value.trim() ? normalizeBase(value) : ''
  const base = selected === apiDefault ? '' : selected
  const party = partyValue.trim() ? normalizeBase(partyValue) : ''
  save('apiBase', base)
  save('localApiChosen', base === developmentBase)
  save('partyBase', party)
  if (read<string | null>('apiBase',null) !== base || read<string | null>('partyBase',null) !== party)
    throw Error('This browser blocked local settings.')
}

// A file:// build and the embedded WebView have different origins from the API.
// Retain the backend's path, query string and any signed parameters verbatim.
export function mediaUrl(value: unknown) {
  const path = string(value)
  if (!path || /^[\\/]{2}/.test(path) || path.includes('\\')) return ''
  try {
    const url = new URL(path.replace(/^\//,''),apiBase + '/')
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return ''
    return url.href
  } catch { return '' }
}

type Params = Record<string,string | number | undefined>
async function json(path: string, params: Params, signal: AbortSignal, base = apiBase) {
  const url = new URL(base + '/api/' + path)
  for (const [key,value] of Object.entries(params)) if (value !== undefined && value !== '') url.searchParams.set(key,String(value))
  // The hosted catalogue can be waking from idle. Give the initial request
  // time to finish and retry a dropped connection once within the same budget.
  const hostedHome = path === 'home' && base === apiDefault && url.protocol === 'https:'
  const deadline = AbortSignal.any([signal,AbortSignal.timeout(hostedHome ? 75000 : 30000)])
  const request = () => fetch(url, {
    signal: deadline,
    cache: 'no-store', credentials: 'omit', headers: { Accept: 'application/json' },
  })
  const response = await request().catch(error => {
    if (!hostedHome || deadline.aborted || !(error instanceof TypeError)) throw error
    return request()
  })
  if (!response.ok) throw Error('Request failed (' + response.status + ')')
  const data = object(await response.json())
  if (data.error) throw Error('The service could not complete this request.')
  return data
}

export function parseTitle(value: unknown): RemoteTitle | undefined {
  const o = object(value)
  const id = positive(o.id)
  const title = string(o.title)
  if (!id || !title || (o.type !== 'tv' && o.type !== 'movie')) return
  const genres = array(o.genres).map(g => string(g) || string(object(g).name)).filter(Boolean)
  const seasons: Season[] = array(o.seasons).flatMap(raw => {
    const s = object(raw)
    const n = s.n === 0 ? 0 : positive(s.n)
    if (n === undefined) return []
    return [{n, name:string(s.name) || 'Season ' + n, episodes:positive(s.episodes) ?? 0}]
  })
  return {
    type: o.type, id, title, year: string(o.year) || positive(o.year)?.toString(),
    genre: genres.slice(0,2).join(' · '), runtime: positive(o.runtime),
    rating: Number(o.rating) > 0 && Number(o.rating) <= 10 ? Number(o.rating) : undefined,
    poster: string(o.poster), backdrop: string(o.backdrop), summary: string(o.overview),
    original_language: string(o.original_language) || undefined, seasons: seasons.length ? seasons : undefined,
  }
}
function titles(list: unknown) {
  if (!Array.isArray(list)) throw Error('Invalid catalogue response.')
  return list.map(parseTitle).filter((t): t is RemoteTitle => !!t)
}

export interface Shelf {title: string, items: RemoteTitle[]}
export async function home(signal: AbortSignal) {
  let restored = false
  const data = await json('home',{},signal).catch(error => {
    if (!legacyLocal || apiBase !== developmentBase || signal.aborted || !(error instanceof TypeError)) throw error
    restored = true
    return json('home',{},signal,apiDefault)
  })
  const rows: Shelf[] = array(data.rows).flatMap(value => {
    const row = object(value)
    const items = titles(row.items)
    return items.length ? [{ title: string(row.title) || 'Browse', items }] : []
  })
  const hero = parseTitle(data.hero) ?? rows[0]?.items[0]
  if (!hero) throw Error('No titles available.')
  signal.throwIfAborted()
  if (legacyLocal && apiBase === developmentBase && read('apiBase','') === initialOverride) {
    if (restored) {
      // Commit only after a valid catalogue. Leave the party URL and all
      // watch progress untouched, including when the default is offline.
      apiBase = apiDefault
      save('apiBase','')
    } else save('localApiChosen',true)
  }
  return {hero,rows,restored}
}
export async function browse(type: MediaType, page: number, signal: AbortSignal, catalogue: 'browse'|'anime' = 'browse') {
  const data = await json(catalogue,{type,page},signal)
  return {items: titles(data.items).filter(t => t.type === type), page, pages: positive(data.pages) ?? page}
}
export async function search(q: string, signal: AbortSignal) {
  return titles((await json('search',{q},signal)).results)
}

// The same object is shared between shelves, details and the player. Keep fetched
// season data on it, but never allocate thousands of placeholder episodes.
export async function details(t: RemoteTitle, signal: AbortSignal) {
  if (t.detailed) return
  const raw = await json('title',{ type:t.type, id:t.id },signal)
  signal.throwIfAborted()
  const parsed = parseTitle({id:t.id, type:t.type, title:t.title, ...raw})
  if (!parsed || parsed.id !== t.id || parsed.type !== t.type) throw Error('Invalid title response.')
  for (const [k,v] of Object.entries(parsed)) if (v !== undefined && v !== '') Object.assign(t,{[k]:v})
  t.detailed = true
}
export async function season(t: RemoteTitle, n: number, signal: AbortSignal) {
  if (t.type !== 'tv' || t.loadedSeasons?.has(n)) return
  const data = await json('season',{id:t.id,n},signal)
  signal.throwIfAborted()
  if (!Array.isArray(data.episodes)) throw Error('Invalid episode response.')
  const episodes = new Map<number,Episode>()
  for (const raw of data.episodes) {
    const item = object(raw)
    const number = positive(item.n)
    if (number) episodes.set(number,{
      season:n, number, title:string(item.title) || 'Episode ' + number,
      summary:string(item.overview), still:string(item.still), minutes:positive(item.runtime)
    })
  }
  t.episodes = [...(t.episodes ?? []).filter(ep => ep.season !== n), ...episodes.values()]
    .sort((a,b) => a.season - b.season || a.number - b.number)
  t.loadedSeasons ??= new Set()
  t.loadedSeasons.add(n)
}

export interface Stream {
  key: string
  play_url: string
  direct_play_url?: string
  hd_play_url?: string
  kind: 'hls' | 'dash' | 'file'
  language: string
  language_code: string
  audioChecked?: boolean
  original: boolean | null
  height?: number
  width?: number
  bandwidth?: number
  server: string
  providerName: string
}
export interface Caption {
  url: string
  source: string
  language: string
  code: string
  default: boolean
  temporary?: boolean
  name?: string
}
export interface SourceStatus {
  checked: number
  pending: string[]
  unavailable: string[]
  issues?: Record<string,string>
}
export interface Resolution {
  streams: Stream[]
  captions: Caption[]
  partial: boolean
  original: string
  status?: SourceStatus
  update?: boolean
}
const providers: Record<string,string> = {
  vidlink:'VidLink',vidrock:'VidRock',vidcore:'VidCore',opensubtitles:'OpenSubtitles',
  vidfast:'VidFast',videasy:'Videasy',vixsrc:'VixSrc',vidspark:'VidSpark',rivestream:'RiveStream',
  imovies:'iMovies',cinejoy:'Cinejoy',movy:'Movy',kaizoku:'Kaizoku',
}
function provider(name: string) {
  const key = name.toLowerCase()
  return Object.hasOwn(providers,key) ? providers[key] : name
}
export const captionLabel = (c: Caption) => [c.language,c.source].filter(Boolean).join(' · ')

function tracks(values: unknown): Caption[] {
  return array(values).flatMap(value => {
    const c = object(value)
    const url = mediaUrl(c.url)
    if (!url) return []
    return [{ url, source: provider(string(c.source)), language: string(c.language) || string(c.code) || 'Subtitles',
      code: string(c.code), default: c.default === true, temporary: c.temporary === true,
      name: c.temporary === true ? decodeURIComponent(url.split('/api/sub/file/')[1] || '') : undefined }]
  })
}

// Playback accepts media only. Never substitute a provider's viewer or
// embed link. Keep opaque and signed media endpoints intact.
function playbackUrl(value: unknown) {
  const url = mediaUrl(value)
  return url && !/\.html?$/i.test(new URL(url).pathname) ? url : ''
}

export function resolution(data: Json, titleLanguage?: string): Resolution {
  const original = languageCode(titleLanguage) || languageCode(data.original_language) || languageCode(data.original)
  const streams: Stream[] = []
  for (const value of array(data.streams)) {
    const s = object(value)
    if (/^(?:embed|iframe|player|html|text\/html)(?:;|$)/i.test(string(s.type))) continue
    const play_url = playbackUrl(s.play_url)
    if (!play_url) continue
    const kind = string(s.kind).toLowerCase() || (/\.mpd(?:$|\?)/i.test(play_url) ? 'dash' : /\.m3u8(?:$|\?)/i.test(play_url) ? 'hls' : 'file')
    if (kind !== 'hls' && kind !== 'dash' && kind !== 'file') continue
    // Only the resolver can opt this source into direct browser delivery.
    // Never infer permission from a provider's raw URL or the relay's query.
    const direct = directUrl(s.direct_play_url)?.href
    const providerName = provider(string(s.providerName) || string(s.provider))
    const height = positive(s.height) || positive(string(s.quality).match(/^(\d+)p?$/i)?.[1])
    const server = string(s.server) || providerName || 'Server ' + (streams.length+1)
    const code = languageCode(s.language_code) || languageCode(s.language) || (s.original === true ? original : '')
    const label = languageName(code) || string(s.language) || 'Unknown language'
    streams.push({
      kind, play_url, key: string(s.key) || [providerName, server, s.language, kind,play_url].join('|'),
      ...(direct && direct !== play_url ? {direct_play_url:direct} : {}),
      hd_play_url:kind === 'hls' ? playbackUrl(s.hd_play_url) || undefined : undefined,
      width:positive(s.width), bandwidth:positive(s.bandwidth),
      server, providerName, height, language:label, language_code:code, audioChecked:s.audio_checked === true,
      original:code && original ? code === original : typeof s.original === 'boolean' && (code || s.original) ? s.original : null,
    })
  }
  const state = object(data.source_status)
  const names = (values: unknown) => array(values).slice(0,20).map(value => provider(string(value))).filter(Boolean)
  const unavailable = names(state.unavailable)
  const issues = object(state.issues)
  const failures = unavailable.flatMap(name => {
    const code = string(issues[name])
    return /^(?:http_[45]\d\d|busy|timeout|browser_unavailable|navigation_failed|verification_error|player_error|no_source)$/.test(code) ? [[name,code]] : []
  })
  const status = Array.isArray(state.pending) ? {
    checked:positive(state.checked) ?? 0, pending:names(state.pending), unavailable,
    ...(failures.length ? {issues:Object.fromEntries(failures)} : {}),
  } : undefined
  return { streams, captions: tracks(data.captions), partial:data.partial === true, original, status }
}

function mediaQuery(t: RemoteTitle, episode?: Episode) {
  return { type:t.type, tmdb:t.id, season:episode?.season, episode:episode?.number, orig:t.original_language }
}
export async function availableCaptions(t: RemoteTitle, episode: Episode | undefined, signal: AbortSignal) {
  return tracks((await json('captions',mediaQuery(t,episode),signal)).captions)
}

/** A downloaded subtitle is deleted from the server when the player closes. */
export async function releaseCaption(caption: Caption) {
  if (!caption.temporary || !caption.name) return
  try {
    await fetch(apiBase + '/api/sub/release?name=' + encodeURIComponent(caption.name),
      { credentials: 'omit', keepalive: true, signal: AbortSignal.timeout(4000) })
  } catch { /* the server sweeps leftovers anyway */ }
}

export async function fetchCaption(caption: Caption, signal: AbortSignal) {
  const response = await fetch(caption.url, {
    signal: AbortSignal.any([signal,AbortSignal.timeout(12000)]), credentials:'omit',
  })
  if (!response.ok) throw Error('Subtitle download failed.')
  const limit = 10 * 1024 * 1024
  return readLimited(response,limit,'Subtitle file is too large.')
}

async function readLimited(response: Response, limit: number, tooLarge: string) {
  if (Number(response.headers.get('content-length')) > limit) throw Error(tooLarge)
  if (!response.body) throw Error('Empty response.')
  const reader = response.body.getReader()
  const parts: BlobPart[] = []
  let length = 0
  try {
    for (;;) {
      const {done,value} = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > limit) {
        await reader.cancel()
        throw Error(tooLarge)
      }
      parts.push(value)
    }
  } finally { reader.releaseLock() }
  return new Blob(parts)
}

// Some older APIs omit the spoken language even when the MPD or HLS
// master has it. Inspect a bounded number of unlabelled manifests only.
// Never request a progressive file or a video segment to infer audio.
async function checkAudio(result: Resolution, signal: AbortSignal) {
  const candidates = result.streams.filter(s => !s.audioChecked && !s.language_code && s.kind !== 'file').slice(0,4)
  const additions = await Promise.all(candidates.map(async source => {
    try {
      const response = await fetch(source.play_url, {
        signal:AbortSignal.any([signal,AbortSignal.timeout(2200)]),credentials:'omit',
      })
      if (!response.ok) { await response.body?.cancel(); return [] }
      const manifest = await (await readLimited(response,2_000_000,'Manifest too large.')).text()
      const dash = source.kind === 'dash' ? dashMetadata(manifest) : undefined
      const codes = dash ? dash.audio_tracks : hlsAudio(manifest)
      if (!codes.length) return []
      if (dash?.height) { source.width = dash.width; source.height = dash.height }
      const first = codes.find(c => c === result.original) || codes[0]
      Object.assign(source,trackSource(source,first,result.original),{key:source.key})
      return codes.filter(c => c !== first).map(code => trackSource(source,code,result.original))
    } catch { return [] }
  }))
  signal.throwIfAborted()
  result.streams.push(...additions.flat())
  return result
}

function waitForUpdate(signal: AbortSignal, delay: number) {
  signal.throwIfAborted()
  return new Promise<void>((resolve,reject) => {
    const timer = setTimeout(() => { signal.removeEventListener('abort',stop); resolve() },delay)
    function stop() { clearTimeout(timer); reject(signal.reason) }
    signal.addEventListener('abort',stop,{once:true})
  })
}

// Keep the original partial retry contract. Only servers advertising
// background providers get a cancellable follow-up for each new result.
// Closing the player cancels the timer as well as any outstanding HTTP request.
export async function* resolveStreams(t: RemoteTitle, ep: Episode | undefined, signal: AbortSignal, metadata?: Promise<void>) {
  const params = mediaQuery(t,ep)
  const data = await json('resolve',params,signal)
  // Older catalogues only supplied the language on the details endpoint.
  // Resolve in parallel, but do not guess when those details arrive last.
  if (!t.original_language && !data.original_language && !data.original &&
      !array(data.streams).some(s => object(s).original === true)) {
    await metadata
    signal.throwIfAborted()
  }
  let result = resolution(data,t.original_language)
  if (result.partial) {
    yield result
    await waitForUpdate(signal,1500)
    const followup = data.wait_for_providers === true ? {...params,complete:1} : params
    result = resolution(await json('resolve',followup,signal),t.original_language)
    result.partial = false
  }
  yield await checkAudio(result,signal)
  let status = result.status
  let retries = 0
  const until = Date.now() + 8 * 60_000
  while (status?.pending.length && Date.now() < until) {
    signal.throwIfAborted()
    const started = Date.now()
    let data: Json
    try {
      data = await json('resolve',{...params,after:status.checked},signal)
      retries = 0
    } catch {
      if (signal.aborted || ++retries > 1) break
      await waitForUpdate(signal,1800)
      continue
    }
    const next = resolution(data,t.original_language || result.original)
    if (!next.status || next.status.checked < status.checked) break
    if (next.status.checked === status.checked && next.status.pending.length) {
      // A long-poll heartbeat carries no new media. Avoid tight loops if
      // an older proxy happens to cache the initial reply.
      if (Date.now() - started < 1200) await waitForUpdate(signal,3000)
      continue
    }
    status = next.status
    next.update = true
    yield await checkAudio(next,signal)
  }
  if (status?.pending.length && !signal.aborted)
    yield {streams:[], captions:[], partial:false, original:result.original, update:true}
}
