import { apiBase, apiDefault } from './api.ts'
import { read, required, save } from './utils.ts'

type Identity = {name:string, browser:string}
export type Activity = {state:'playing'|'paused'|'loading', title:string}

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
  byte.toString(16).padStart(2,'0')).join('')
const loopback = (host: string) => ['localhost','127.0.0.1','[::1]'].includes(host)

function cleanName(text: string) {
  const name = text.normalize('NFC').replace(/[\p{Cc}\p{Bidi_Control}]/gu,'').trim().replace(/\s+/gu,' ')
  return name.length <= 32 && /[\p{L}\p{N}\p{Emoji_Presentation}]/u.test(name) ? name : ''
}
function remembered() {
  const saved = read<Identity | null>('viewer',null)
  if (!saved || typeof saved.name !== 'string' || typeof saved.browser !== 'string' ||
      !/^[a-f0-9]{32}$/.test(saved.browser)) return
  const name = cleanName(saved.name)
  if (name) return {name,browser:saved.browser}
}

export function siteViewer(activity: () => Activity | undefined) {
  // The native WebView and downloaded HTML keep their original entrance.
  if (!['http:','https:'].includes(location.protocol) || location.hostname === 'vesper.localhost') return
  // Never forward a name to a video API or party server selected in Settings.
  const base = loopback(location.hostname)
    ? loopback(new URL(apiBase).hostname) ? apiBase : location.origin
    : apiDefault
  const endpoint = base + '/api/presence'
  const prompt = required('#viewer-prompt')
  const input = required<HTMLInputElement>('#viewer-name')
  const error = required('#viewer-error')
  const change = required('#viewer-change')
  const note = required('#viewer-note')
  const gate = required('#entrance')
  let identity = remembered()
  let tab = randomId()
  let seq = 0, timer = 0, lastSent = 0
  let current = '', started = false, away = false

  function editName(edit: boolean) {
    prompt.hidden = note.hidden = !edit
    change.hidden = edit
    gate.classList.toggle('naming',edit)
    if (identity) {
      required('span',change).textContent = identity.name
      input.value = identity.name
    }
  }
  editName(!identity)
  change.addEventListener('click', () => {
    editName(true)
    input.focus()
    input.select()
  })
  input.addEventListener('input',() => {
    error.hidden = true
    input.removeAttribute('aria-invalid')
  })

  function confirm() {
    if (prompt.hidden && identity) return true
    const name = cleanName(input.value)
    if (!name) {
      input.setAttribute('aria-invalid','true')
      error.hidden = false
      input.focus()
      return false
    }
    identity = {name,browser:remembered()?.browser ?? randomId()}
    save('viewer',identity)
    input.blur()
    return true
  }

  function send(leaving = false, force = false) {
    if (!started || !identity) return
    const now = activity()
    const hidden = document.hidden && now?.state !== 'playing' && now?.state !== 'loading'
    const state = leaving || hidden ? 'left' : now?.state ?? 'browsing'
    const data = state === 'left' ? {state} : {state,name:identity.name,title:now?.title}
    const key = JSON.stringify(data)
    if (key === current && (!force || state === 'left')) return
    current = key
    lastSent = Date.now()
    // A simple, write-only request. Nothing waits for it, even on first play.
    void fetch(endpoint,{
      method:'POST', credentials:'omit', referrerPolicy:'no-referrer', redirect:'error',
      keepalive:true, body:JSON.stringify({browser:identity.browser,tab,seq:++seq,...data}),
    }).catch(() => {})
  }
  function changed() {
    if (!started || away || timer) return
    // Coalesce buffering, seeking and source changes. Never send timeupdate events.
    timer = window.setTimeout(() => { timer = 0; if (!away) send() },
      Math.max(300,1000 - (Date.now() - lastSent)))
  }
  function start() {
    if (started || !identity) return
    started = true
    send()
    const player = required('#player')
    for (const event of ['playing','waiting','pause','ended','error','emptied','canplay'])
      player.addEventListener(event,changed,true)
    window.setInterval(() => { if (!away) send(false,true) },30_000)
    document.addEventListener('visibilitychange',() => { if (!away) send() })
    window.addEventListener('pagehide',() => { away = true; send(true) })
    window.addEventListener('pageshow',() => { if (away) { away = false; send(false,true) } })
    window.addEventListener('online',() => { if (!away) send(false,true) })
  }
  window.addEventListener('storage',event => {
    if (event.key !== 'vesper.viewer') return
    const next = remembered()
    if (!next) return
    if (identity && next.browser !== identity.browser) {
      send(true)
      tab = randomId()
      seq = 0
    }
    identity = next
    if (!started && (!change.hidden || !input.value)) editName(false)
    else changed()
  })
  return {confirm,start,changed}
}
