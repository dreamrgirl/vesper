import './entry.css'
import './browse.css'
import './responsive.css'
import './player.css'
import './network.css'
import './party.css'
import './call.css'
import './stream.css'
import { streamDialog } from './open-stream.ts'
import * as api from './api.ts'
import { titleKey, episodeAt, type Title, type LocalTitle, type RemoteTitle, type Episode } from './catalog.ts'
import { Party } from './party.ts'
import { partyControls } from './party-ui.ts'
import { inProgress, resumeEpisode, forget, storedCards, toggleList, inList } from './history.ts'
import { logo, icon } from './icons.ts'
import { rail, hero, tile, detail, listButton, episodeRows } from './views.ts'
import { esc, required } from './utils.ts'
import { importFiles, isSubtitle, thumbnail, videoTypes } from './local.ts'
import { entrance } from './entrance.ts'
import { siteViewer } from './viewer.ts'
import { Player } from './player.ts'

const header = required('#header')
const browse = required('#browse')
const details = required<HTMLDialogElement>('#details')
const screen = required<HTMLDialogElement>('#player')
const party = new Party()
const room = partyControls(party,returnToFilm)
let browsingInCall = false
const search = required('#search')
const query = required<HTMLInputElement>('#query')
const files = required<HTMLInputElement>('#files')
const clear = required<HTMLButtonElement>('#clear')
const find = required<HTMLButtonElement>('#find')
const open = required<HTMLButtonElement>('#open')
const link = required<HTMLButtonElement>('#open-stream')
const stream = streamDialog(title => start(title,undefined,true))
const dropzone = required('.dropzone')
const toast = required('#toast')
const local: LocalTitle[] = []
const names = { home: 'Home', series: 'Series', movies: 'Movies', anime: 'Anime', list: 'My List' }
let animeType: 'tv' | 'movie' = 'tv'
type Page = keyof typeof names
let page: Page = 'home'
let active: Title | undefined
let player: Player | undefined
const viewer = siteViewer(() => player?.activity)
let noticeTimer = 0
let hasEntered = false
let dragged = 0
let opener: HTMLElement | null = null

required('.brand').innerHTML = logo
find.innerHTML = icon('search')
open.insertAdjacentHTML('afterbegin', icon('folder'))
link.insertAdjacentHTML('afterbegin', icon('link'))
clear.innerHTML = icon('close')
files.accept = videoTypes + ',.srt,.vtt'
const known = new Map<string,RemoteTitle>(storedCards().map(t => [titleKey(t),t]))
const lookup = (id?: string) => id ? known.get(id) ?? local.find(t => titleKey(t) === id) : undefined
const connection = required<HTMLDialogElement>('#connection')
const endpoint = required<HTMLInputElement>('#api-url')
const roomEndpoint = required<HTMLInputElement>('#party-url')
const settingsError = required('#config-error')
function settings() {
  endpoint.placeholder = api.apiDefault
  endpoint.value = api.apiBase === api.apiDefault ? '' : api.apiBase
  roomEndpoint.value = api.partyOverride
  roomEndpoint.placeholder = api.partyDefault
  settingsError.hidden = true
  connection.showModal()
  endpoint.select()
}
required('#configure').addEventListener('click',settings)
required('#cancel-settings').addEventListener('click',() => connection.close())
required('form',connection).addEventListener('submit',e => {
  e.preventDefault()
  try { api.setBase(endpoint.value,roomEndpoint.value); location.reload() }
  catch {
    settingsError.textContent = 'Check the HTTP or HTTPS address and allow local storage.'
    settingsError.hidden = false
  }
})
// Retain the title text if an image is missing or the TMDB CDN is unreachable.
document.addEventListener('error',e => {
  if (e.target instanceof HTMLImageElement) e.target.remove()
},true)

function canonical(t: RemoteTitle) {
  const key = titleKey(t)
  const old = known.get(key)
  if (old?.detailed) return old
  if (old) {
    for (const [name,value] of Object.entries(t)) if (value !== undefined && value !== '') Object.assign(old,{[name]:value})
    return old
  }
  known.set(key,t)
  return t
}
let feature: RemoteTitle | undefined
let rows: api.Shelf[] = []
let homeState: 'loading' | 'ready' | 'error' = 'loading'
let slowHome = false
let recoveredHome = false
let listState: 'loading' | 'ready' | 'error' = 'ready'
let homeRequest = new AbortController()
let listRequest = new AbortController()
let infoRequest = new AbortController()
let results: RemoteTitle[] = []
let pageNumber = 0, pages = 0, searchTimer = 0
let playFirst = false

async function loadHome() {
  homeRequest.abort()
  homeRequest = new AbortController()
  const {signal} = homeRequest
  homeState = 'loading'
  slowHome = false
  const pending = window.setTimeout(() => {
    if (signal.aborted) return
    slowHome = true
    if (page === 'home' && !query.value.trim()) render(true)
  },4500)
  if (page === 'home' && !query.value.trim()) render(true)
  try {
    const response = await api.home(signal)
    if (signal.aborted) return
    feature = canonical(response.hero)
    rows = response.rows.map(r => ({title:r.title,items:r.items.map(canonical)}))
    homeState = 'ready'
    if (response.restored) {
      if (hasEntered) notify('Reconnected to the default Vesper server.')
      else recoveredHome = true
    }
  } catch {
    if (signal.aborted) return
    homeState = 'error'
  } finally { clearTimeout(pending) }
  if (page === 'home' && !query.value.trim()) render(true)
}

function loadPage(more = false, debounce = false) {
  clearTimeout(searchTimer)
  listRequest.abort()
  listRequest = new AbortController()
  const {signal} = listRequest
  const term = query.value.trim()
  playFirst = false
  if (!more) { results = []; pageNumber = pages = 0 }
  if (!term && (page === 'home' || page === 'list')) {
    listState = 'ready'
    render()
    return
  }
  const type = page === 'anime' ? animeType : page === 'movies' ? 'movie' : 'tv'
  listState = 'loading'
  render(more)
  async function fetchPage() {
    try {
      const response = term
        ? { items:await api.search(term,signal), page:1, pages:1 }
        : await api.browse(type,pageNumber+1,signal,page === 'anime' ? 'anime' : 'browse')
      if (signal.aborted) return
      const merged = new Map(results.map(t => [titleKey(t),t]))
      for (const item of response.items) merged.set(titleKey(item),canonical(item))
      results = [...merged.values()]
      pages = response.pages
      pageNumber = response.page
      listState = 'ready'
    } catch {
      if (signal.aborted) return
      listState = 'error'
    }
    render(more)
    if (playFirst && !player && !details.open && !connection.open && !room.dialog.open && !stream.open) browse.querySelector<HTMLButtonElement>('.tile-play')?.click()
    playFirst = false
  }
  if (debounce) searchTimer = window.setTimeout(fetchPage,220)
  else void fetchPage()
}

function status(state: typeof listState) {
  if (state === 'loading') {
    const warming = slowHome && page === 'home' && !query.value.trim() && api.apiDefault.startsWith('https://')
    return '<div role="status" class="catalogue-status"><span class="loader"></span>' +
      (warming ? 'Still connecting… The server may take a minute to wake up.' : 'Loading titles…') + '</div>'
  }
  if (state === 'error') return `<div class="catalogue-status" role="alert">
    <h2>Can’t load titles</h2><p>${page === 'anime' && !query.value.trim()
      ? 'The anime catalogue is unavailable on this server.'
      : 'Couldn’t reach the catalogue at ' + esc(api.apiBase) + '.'}</p>
    <div class="cta"><button class="action primary" data-action="retry">Retry</button>
    ${api.apiBase !== api.apiDefault ? '<button class="action secondary" data-action="default-api">Use default server</button>' : ''}
    <button class="action secondary" data-action="settings">Connection settings</button></div></div>`
  return ''
}

function notify(message: string) {
  toast.hidden = false
  toast.textContent = message
  clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => { toast.hidden = true }, 2900)
}

function syncRail(track: HTMLElement) {
  const root = track.parentElement!
  required('.prev', root).hidden = track.scrollLeft < 2
  required('.next', root).hidden = track.scrollLeft + track.clientWidth >= track.scrollWidth - 2
}
const resize = new ResizeObserver(entries => entries.forEach(e => syncRail(e.target as HTMLElement)))

function render(keep = false) {
  const scrolls = new Map<string | null,number>()
  if (keep) browse.querySelectorAll<HTMLElement>('.rail').forEach(r =>
    scrolls.set(r.closest('section')!.getAttribute('aria-label'), r.scrollLeft))
  resize.disconnect()
  const term = query.value.trim().toLowerCase()
  const titles = [...local,...known.values()]
  const isHome = page === 'home' && !term
  header.classList.toggle('flat', !isHome || !feature)
  if (!player) document.title = term ? 'Search · Vesper' : isHome ? 'Vesper' : names[page] + ' · Vesper'
  header.querySelectorAll<HTMLButtonElement>('nav button').forEach(button => {
    if (!term && button.dataset.page === page) button.setAttribute('aria-current','page')
    else button.removeAttribute('aria-current')
  })
  if (isHome) {
    const ongoing = titles.filter(inProgress).sort((a,b) => inProgress(b).updated - inProgress(a).updated)
    browse.innerHTML = (feature ? hero(feature) : '<section class="empty-home">' + status(homeState) + '</section>') +
      '<div class="shelves">' + rail('Continue Watching',ongoing,true) + rail('On This Device',local) +
      rows.map(row => rail(row.title,row.items)).join('') + '</div>'
    browse.querySelectorAll<HTMLElement>('.rail').forEach(track => {
      track.scrollLeft = scrolls.get(track.closest('section')!.getAttribute('aria-label')) ?? 0
      track.addEventListener('scroll', () => syncRail(track), { passive: true })
      resize.observe(track)
    })
  } else {
    const myList = page === 'list' && !term
    const anime = page === 'anime' && !term
    const own = local.filter(t => term
      ? [t.title,...t.episodes?.map(ep => ep.title) ?? []].join(' ').toLowerCase().includes(term)
      : !anime && t.type === (page === 'movies' ? 'movie' : 'tv'))
    const filtered = myList ? titles.filter(inList) : [...own,...results]
    const heading = term ? 'Search results for “' + esc(query.value.trim()) + '”' : names[page]
    const empty = myList
      ? '<h2>Your list is empty</h2><p>Use the + button on a title to save it here.</p><button class="action primary" data-page="home">Browse titles</button>'
      : '<h2>No matches</h2><p>Try a different title.</p>'
    const grid = filtered.length ? '<div class="tiles">' + filtered.map(t => tile(t,false,true)).join('') + '</div>'
      : listState === 'ready' ? '<div class="empty">' + empty + '</div>' : ''
    const more = !myList && listState === 'ready' && pageNumber < pages
      ? '<button class="action secondary more" data-action="more">Load more</button>' : ''
    const title = anime ? `<div class="anime-heading">
      <h1>Anime</h1>
      <div role="group" aria-label="Anime format">
        <button data-anime="tv" aria-pressed="${animeType === 'tv'}">Series</button>
        <button data-anime="movie" aria-pressed="${animeType === 'movie'}">Movies</button>
      </div>
    </div>` : '<h1>' + heading + '</h1>'
    browse.innerHTML = `<section class="collection">${title}${grid}${status(listState)}${more}</section>`
  }
  if (!keep) window.scrollTo(0,0)
}

function showSearch(visible: boolean) {
  search.classList.toggle('expanded',visible)
  clear.hidden = query.hidden = !visible
  find.setAttribute('aria-expanded', String(visible))
  if (visible) { query.focus(); query.select() }
  else query.value = ''
}
function navigate(to: Page) {
  showSearch(false)
  if (page !== to) history.pushState({page:to},'', '#' + to)
  page = to
  loadPage()
}

function rememberOverlay() {
  if (!player && !details.open) {
    opener = document.activeElement as HTMLElement
    history.pushState({page, overlay:true},'')
  }
}
function closeOverlay() {
  if (history.state?.overlay) history.back()
  else dismiss()
}
function dismiss() {
  infoRequest.abort()
  const wasPlaying = !!player
  const source = opener?.closest<HTMLElement>('[data-id]')?.dataset.id
  const action = opener?.dataset?.action
  player?.destroy()
  player = undefined
  viewer?.changed()
  if (wasPlaying) {
    if (party.host) party.clearTitle()
    else if (party.guest && party.clock.media) {
      if (room.call.active) {
        browsingInCall = true
        party.status('ready')
      } else party.leave()
    }
  }
  details.close()
  details.innerHTML = ''
  if (wasPlaying) render(true)
  active = undefined
  if (opener && !opener.isConnected && source) {
    opener = [...browse.querySelectorAll<HTMLElement>('[data-id]')].find(el => el.dataset.id === source)
      ?.querySelector<HTMLElement>('[data-action="' + action + '"]') ?? null
  }
  opener?.focus({preventScroll:true})
  opener = null
}
function start(t: Title, ep?: Episode, restart = false, followRoom = false) {
  if (party.code && (t.local || party.guest && !followRoom)) { room.show(); return }
  rememberOverlay()
  active = t
  infoRequest.abort()
  details.close()
  details.innerHTML = ''
  if (!player) player = new Player(screen,closeOverlay,kind => kind === 'stream' ? showStream() : files.click(),party,room)
  player.open(t,ep ?? resumeEpisode(t),restart,followRoom)
  viewer?.changed()
}

function returnToFilm() {
  const { media } = party.clock
  if (!party.connected || !media) return
  browsingInCall = false
  room.dialog.close()
  connection.close()
  const t = known.get(media.type + ':' + media.id) ?? canonical({
    type:media.type, id:media.id, title:'Watch party', genre:'', summary:'',
  })
  const ep = media.type === 'tv' ? episodeAt(t,media.season!,media.episode!) : undefined
  start(t,ep,true,true)
}

party.oncontrol = request => player?.applyControl(request)
party.onchange = event => {
  const entering = event === 'joined' || event === 'restored'
  if (entering && stream.open) stream.close()
  const { media } = party.clock
  if (!media || !party.code) browsingInCall = false
  if ((entering || event === 'state') && (party.guest || event === 'restored')) {
    if (media) {
      if (!browsingInCall && !player?.matches(media)) returnToFilm()
      else if (entering) room.dialog.close()
    } else if (player || entering) {
      if (player) {
        dismiss()
        if (history.state?.overlay) history.back()
      }
      if (!room.call.active) room.show()
    }
  }
  player?.partyChanged(event)
  room.update(event)
  if (event === 'ended' && !player && !room.dialog.open) notify(party.message)
  if (entering && room.dialog.open) required('#party-return').focus({preventScroll:true})
}

function info(t: Title) {
  rememberOverlay()
  active = t
  infoRequest.abort()
  infoRequest = new AbortController()
  const {signal} = infoRequest
  details.innerHTML = detail(t)
  details.showModal()
  details.scrollTop = 0
  if (t.local) return
  void (async () => {
    try { await api.details(t,signal) } catch { /* A sparse title can still resolve. */ }
    if (signal.aborted) return
    const focused = (document.activeElement as HTMLElement)?.dataset.action
    details.innerHTML = detail(t)
    if (focused) details.querySelector<HTMLButtonElement>('[data-action="' + focused + '"]')?.focus({preventScroll:true})
    const ep = resumeEpisode(t)
    if (ep) void showSeason(t,ep.season)
  })()
}
async function showSeason(t: Title,n: number) {
  const {signal} = infoRequest
  const target = required('.ep-rows',details)
  target.innerHTML = episodeRows(t,n)
  if (t.local) return
  target.dataset.season = String(n)
  try {
    await api.season(t,n,signal)
    if (!signal.aborted && target.dataset.season === String(n)) target.innerHTML = episodeRows(t,n)
  } catch {
    if (!signal.aborted && target.dataset.season === String(n)) target.innerHTML =
      '<button class="season-status" data-action="retry-season" data-season="' + n + '">Couldn’t load episodes. Retry</button>'
  }
}
function click(e: MouseEvent) {
  const button = (e.target as Element).closest<HTMLButtonElement>('button')
  if (!button) return
  if (button.dataset.page) return navigate(button.dataset.page as Page)
  const format = button.dataset.anime
  if (format === 'tv' || format === 'movie') {
    if (animeType === format) return
    animeType = format
    loadPage()
    return
  }
  const { action, season, number } = button.dataset
  if (action === 'close') return closeOverlay()
  if (action === 'settings') return settings()
  if (action === 'default-api') {
    try { api.setBase('',api.partyOverride); location.reload() }
    catch { notify('Couldn’t save your connection settings.') }
    return
  }
  if (action === 'retry') {
    if (page === 'home' && !query.value.trim()) void loadHome()
    else loadPage(pageNumber > 0)
    return
  }
  if (action === 'more') return loadPage(true)
  if (action === 'retry-season' && active) return void showSeason(active,Number(season))
  if (action === 'prev' || action === 'next') {
    const rail = required('.rail',button.parentElement!)
    const step = required('.tile', rail).offsetWidth + parseFloat(getComputedStyle(rail).columnGap)
    const count = Math.max(1, Math.floor((rail.clientWidth - 2 * button.offsetWidth) / step + .1))
    rail.scrollBy({ left: (action === 'prev' ? -1 : 1) * step * count,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    return
  }
  const t = lookup(button.closest<HTMLElement>('[data-id]')?.dataset.id)
  if (!t) return
  switch (action) {
    case 'info': info(t); break
    case 'play': start(t); break
    case 'restart': start(t, undefined, true); break
    case 'episode': start(t, t.episodes?.find(ep => ep.season === Number(season) && ep.number === Number(number))); break
    case 'forget':
      forget(t)
      render(true)
      if (details.open) closeOverlay()
      notify('Removed from Continue Watching')
      break
    case 'save': {
      const added = toggleList(t)
      for (const parent of document.querySelectorAll<HTMLElement>('[data-id]')) {
        if (parent.dataset.id !== titleKey(t)) continue
        const old = parent.querySelector<HTMLButtonElement>('[data-action="save"]')
        if (!old) continue
        const focused = document.activeElement === old
        old.outerHTML = listButton(t)
        if (focused) parent.querySelector<HTMLButtonElement>('[data-action="save"]')?.focus({preventScroll:true})
      }
      if (page === 'list' && !query.value.trim()) render(true)
      if (!details.open) notify(added ? 'Added to My List' : 'Removed from My List')
      break
    }
  }
}
for (const host of [header, browse, details]) host.addEventListener('click',click)
details.addEventListener('change', e => {
  if ((e.target as Element).matches('select') && active) {
    void showSeason(active,Number((e.target as HTMLSelectElement).value))
  }
})
details.addEventListener('cancel', e => { e.preventDefault(); closeOverlay() })
details.addEventListener('click', e => {
  if (e.target === details) closeOverlay()
})

function showStream(value = '') {
  playFirst = false
  if (party.code) { notify('Leave the watch party to open a private stream.'); return }
  stream.show(value)
}
link.addEventListener('click', () => showStream())
// Pasting a signed link into Search shouldn't send it to the catalogue API.
query.addEventListener('paste',event => {
  const text = event.clipboardData?.getData('text/plain').trim()
  if (!text || !/^https?:\/\//i.test(text)) return
  event.preventDefault()
  showStream(text)
})

find.addEventListener('click', () => showSearch(true))
clear.addEventListener('click', () => { showSearch(false); loadPage(); find.focus() })
query.addEventListener('input', () => {
  // Mobile keyboards, autofill and drops may insert a URL without a paste event.
  const value = query.value.trim()
  if (/^https?:\/\//i.test(value)) {
    query.value = ''
    loadPage()
    showStream(value)
    return
  }
  loadPage(false,true)
})
query.addEventListener('keydown', e => {
  if (e.key === 'Enter' && query.value.trim()) {
    if (listState === 'loading') playFirst = true
    else browse.querySelector<HTMLButtonElement>('.tile-play')?.click()
  }
})
header.addEventListener('focusout', () => {
  requestAnimationFrame(() => {
    if (!query.value && !search.contains(document.activeElement)) showSearch(false)
  })
})
const invite = location.hash.startsWith('#party=') ? location.hash.slice(7) : undefined
if (invite !== undefined || party.canResume) required('#enter span').textContent = invite !== undefined ? 'Join watch party' : 'Rejoin party'
const enter = entrance(() => {
  hasEntered = true
  viewer?.start()
  if (recoveredHome) notify('Reconnected to the default Vesper server.')
  if (invite !== undefined || party.canResume) {
    room.show()
    if (invite !== undefined) {
      history.replaceState({page},'', '#' + page)
      room.join(invite)
    } else party.restore()
    return
  }
  if (document.activeElement === document.body) browse.querySelector<HTMLButtonElement>('.primary')?.focus({preventScroll:true})
},viewer?.confirm)
document.addEventListener('keydown', event => {
  if (!hasEntered || event.defaultPrevented || connection.open || room.dialog.open || stream.open) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') {
    event.preventDefault()
    if (party.code) room.show()
    else files.click()
    return
  }
  if (player || details.open) return
  if (event.key === 'Escape' && !query.hidden) {
    event.preventDefault()
    clear.click()
    return
  }
  if (event.target === query || event.metaKey || event.altKey || event.ctrlKey) return
  if (event.key === '/') {
    event.preventDefault()
    showSearch(true)
    return
  }
  const card = (event.target as Element)?.closest('.tile')
  if (card && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
    event.preventDefault()
    const next = event.key === 'ArrowLeft' ? card.previousElementSibling : card.nextElementSibling
    next?.querySelector<HTMLButtonElement>('.tile-play')?.focus()
  }
})

window.addEventListener('scroll', () => header.classList.toggle('scrolled', scrollY > 22), {passive:true})
window.addEventListener('popstate', () => {
  if (stream.open) stream.close()
  if (room.dialog.open && !(party.guest && !party.clock.media && !player)) room.dialog.close()
  if (player || details.open) {
    dismiss()
    if (history.state?.page !== page) history.replaceState({page},'', '#' + page)
    return
  }
  if (history.state?.overlay) history.replaceState({page},'')
  const target = history.state?.page
  if (target && Object.hasOwn(names,target) && target !== page) {
    page = target
    showSearch(false)
    loadPage()
  }
})

// Thumbnail extraction is serial, so a whole season never starts many decoders at once.
let pending = Promise.resolve()
function loadLocal(chosen: File[]) {
  if (!chosen.length) return
  if (chosen.every(isSubtitle)) {
    if (player) void player.addSubtitles(chosen[0])
    else notify('Open a video first, or select the video and subtitles together.')
    return
  }
  if (party.code) { room.show(); return }
  const { first, added, count } = importFiles(chosen, local)
  if (!first) { notify('Choose a video file to play.'); return }
  if (!player && !details.open) navigate('home')
  else {
    showSearch(false)
    page = 'home'
    loadPage()
  }
  const [title] = added
  if (added.length === 1) start(title, count === 1 ? first.ep : resumeEpisode(title))
  else {
    if (player || details.open) closeOverlay()
    notify(added.length + ' titles opened')
  }
  for (const t of added) pending = pending.then(async () => {
    if (t.thumbnail) return
    t.thumbnail = await thumbnail((t.file || t.episodes?.[0].file)!)
    if (t.thumbnail && !player && !details.open) render(true)
  }).catch(() => {})
}
open.addEventListener('click', () => files.click())
files.addEventListener('change', () => { loadLocal(Array.from(files.files ?? [])); files.value = '' })
window.addEventListener('dragenter', e => {
  if (!e.dataTransfer?.types.includes('Files')) return
  dragged++
  if (!player && !details.open) dropzone.hidden = false
})
window.addEventListener('dragover', e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() })
window.addEventListener('dragleave', () => {
  dragged = Math.max(0,dragged-1)
  if (!dragged) dropzone.hidden = true
})
window.addEventListener('drop', e => {
  e.preventDefault()
  dragged = 0
  dropzone.hidden = true
  if (!hasEntered && !enter()) return
  loadLocal(Array.from(e.dataTransfer?.files ?? []))
})

const path = location.hash.slice(1)
if (Object.hasOwn(names,path)) page = path as Page
history.replaceState({page},'')
if (page !== 'home') loadPage()
void loadHome()
