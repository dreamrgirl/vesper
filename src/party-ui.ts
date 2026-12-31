import { displayCode, parseCode, type Party, type PartyEvent } from './party.ts'
import { icon } from './icons.ts'
import { required } from './utils.ts'
import { callControls } from './call-ui.ts'

const statuses = {
  ready:'Ready', loading:'Loading', playing:'Watching', paused:'Paused',
  blocked:'Tap Play', error:'Can’t play', reconnecting:'Reconnecting',
}

function invite(code: string) {
  const standalone = location.protocol === 'file:' || location.hostname === 'vesper.localhost'
  const site = standalone ? import.meta.env?.VITE_SITE_URL : location.href
  if (!site) return ''
  let url: URL
  try { url = new URL(site) } catch { return '' }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return ''
  url.search = ''
  url.hash = 'party=' + displayCode(code)
  return url.href
}

export function partyControls(party: Party, returnToFilm: () => void) {
  const dialog = required<HTMLDialogElement>('#party')
  const entry = required<HTMLButtonElement>('#party-entry')
  const create = required<HTMLButtonElement>('#party-create')
  const input = required<HTMLInputElement>('#party-input')
  const close = required<HTMLButtonElement>('#party-close')
  const done = required<HTMLButtonElement>('#party-return')
  const leave = required<HTMLButtonElement>('#party-leave')
  const code = required<HTMLButtonElement>('#party-code')
  const link = required<HTMLButtonElement>('#party-link')
  const share = required<HTMLButtonElement>('#party-share')
  const manual = required<HTMLInputElement>('#party-manual')
  const feedback = required('#party-feedback')
  const status = required('#party-status')
  const roster = required('#party-members')
  const player = required<HTMLDialogElement>('#player')
  const call = callControls(party,dialog,player,returnToFilm)
  let feedbackTimer = 0

  entry.insertAdjacentHTML('afterbegin',icon('people'))
  create.insertAdjacentHTML('afterbegin',icon('plus'))
  code.insertAdjacentHTML('beforeend',icon('copy'))
  link.insertAdjacentHTML('afterbegin',icon('link'))
  share.innerHTML = icon('share')
  close.innerHTML = icon('close')

  function update(event?: PartyEvent) {
    call.update(event)
    if (event === 'state') return
    const active = !!party.code
    const connecting = party.phase === 'connecting'
    const pending = connecting || party.phase === 'reconnecting'
    const count = party.members.filter(m => m.status !== 'reconnecting').length
    const label = 'Watch party' + (active ? pending ? ' · Reconnecting' : ' · ' + count + ' in room' : '')
    for (const button of [entry,player.querySelector<HTMLButtonElement>('[data-do="party"]')]) {
      if (!button) continue
      button.setAttribute('aria-label',label)
      button.setAttribute('aria-haspopup','dialog')
      button.dataset.tip = label
      if (active) button.dataset.count = pending ? '…' : String(count)
      else delete button.dataset.count
    }
    required('#open').hidden = active
    required('#party-start').hidden = active || connecting
    required('#party-room').hidden = !active
    status.hidden = !pending && event !== 'error' && event !== 'ended'
    status.textContent = pending ? connecting ? 'Connecting to the room…' : 'Reconnecting to the party…' : party.message
    status.classList.toggle('problem',!pending)
    if (!active) return

    const help = required('#party-help')
    if (party.host) {
      if (!player.open) help.textContent = 'You’re the host. Share the code, then choose a title.'
      else if (party.shared) help.textContent = 'Everyone can play, pause and seek. You choose titles, episodes and speed.'
      else help.textContent = party.clock.playing ? 'You’re the host. Anyone with the code can join.'
        : 'You’re the host. Press Play when everyone is ready.'
    } else help.textContent = player.open ? party.shared
      ? 'Everyone can play, pause and seek. Audio and subtitles stay on your device.'
      : 'This room uses host controls. Audio and subtitles are yours to choose.'
      : party.clock.media ? 'Return to the video to catch up with the party.' : 'Waiting for the host to choose a title…'
    required('strong',code).textContent = displayCode(party.code)
    link.hidden = !invite(party.code)
    share.hidden = !navigator.share || !matchMedia('(pointer:coarse)').matches
    required('#party-count').textContent = 'In the room · ' + count + ' of ' + party.limit
    roster.replaceChildren(...party.members.map(m => {
      const li = document.createElement('li')
      const role = document.createElement('span')
      role.textContent = (m.id === 0 ? 'Host' : 'Guest ' + m.id) + (m.id === party.id ? ' (you)' : '')
      const state = document.createElement('span')
      state.textContent = statuses[m.status]
      if (m.call) {
        const device = document.createElement('span')
        device.className = 'caller'
        device.innerHTML = icon(m.camera ? 'camera' : 'audio')
        device.setAttribute('role','img')
        device.setAttribute('aria-label',m.camera ? 'In call with camera on' : 'In call')
        device.title = device.getAttribute('aria-label')!
        state.prepend(device)
      }
      li.append(role,state)
      return li
    }))
    done.textContent = player.open || party.guest && party.clock.media ? 'Back to video' : party.host ? 'Choose a title' : 'Browse while waiting'
    leave.textContent = party.host ? 'End party' : 'Leave party'
  }

  function show() {
    update()
    if (!dialog.open) {
      feedback.textContent = ''
      manual.hidden = true
      dialog.showModal()
      if (party.code) done.focus({preventScroll:true})
      else create.focus({preventScroll:true})
    }
  }

  async function copy(text: string, message: string) {
    clearTimeout(feedbackTimer)
    manual.hidden = true
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      manual.value = text
      manual.hidden = false
      manual.select()
      let copied = false
      try { copied = document.execCommand('copy') } catch { /* Select manually. */ }
      if (!copied) {
        feedback.textContent = 'Select the text above to copy it.'
        return
      }
      manual.hidden = true
    }
    feedback.textContent = message
    feedbackTimer = window.setTimeout(() => { feedback.textContent = '' },2400)
  }

  function join(text: string) {
    const id = parseCode(text)
    if (!id) {
      status.textContent = 'Enter the 8-character code or paste the invite link.'
      status.hidden = false
      status.classList.add('problem')
      input.focus()
      return
    }
    input.value = displayCode(id)
    party.enter(id)
  }

  required('#party-join').addEventListener('submit',e => { e.preventDefault(); join(input.value) })
  create.addEventListener('click',() => party.enter())
  entry.addEventListener('click',show)
  close.addEventListener('click',() => dialog.close())
  done.addEventListener('click',() => {
    if (!player.open && party.guest && party.clock.media) returnToFilm()
    else dialog.close()
  })
  leave.addEventListener('click',() => { dialog.close(); party.leave() })
  dialog.addEventListener('click',e => { if (e.target === dialog) dialog.close() })
  dialog.addEventListener('close',() => {
    if (party.phase === 'connecting') party.leave()
    input.value = ''
  })
  code.addEventListener('click',() => void copy(displayCode(party.code),'Room code copied'))
  link.addEventListener('click',() => void copy(invite(party.code),'Invite link copied'))
  share.addEventListener('click',async () => {
    const url = invite(party.code)
    try {
      await navigator.share({title:'Vesper watch party',text:'Join my watch party · ' + displayCode(party.code),url:url || undefined})
    } catch (error) {
      if ((error as Error).name !== 'AbortError') void copy(url || displayCode(party.code),'Invite copied')
    }
  })
  return { dialog, show, join, update, call }
}
