import type { LocalTitle } from './catalog.ts'
import { icon } from './icons.ts'
import { streamTitle } from './stream-link.ts'
import { required } from './utils.ts'

export function streamDialog(play: (title: LocalTitle) => void) {
  const dialog = required<HTMLDialogElement>('#stream-dialog')
  const form = required<HTMLFormElement>('form',dialog)
  const input = required<HTMLInputElement>('#stream-url')
  const error = required('#stream-error')
  const cancel = required('#stream-close')
  cancel.innerHTML = icon('close')
  required('button[type="submit"]',form).insertAdjacentHTML('afterbegin',icon('play'))

  function clearError() {
    error.hidden = true
    input.removeAttribute('aria-invalid')
  }
  function close() {
    input.value = ''
    clearError()
    dialog.close()
  }
  function show(value = '') {
    input.value = value
    dialog.showModal()
    input.focus()
  }
  cancel.addEventListener('click',close)
  dialog.addEventListener('cancel',event => { event.preventDefault(); close() })
  dialog.addEventListener('click',event => { if (event.target === dialog) close() })
  // A second link can be entered over a failed player. Its shortcuts must
  // never consume keystrokes intended for the form.
  dialog.addEventListener('keydown',event => event.stopPropagation())
  input.addEventListener('input',clearError)
  form.addEventListener('submit',event => {
    event.preventDefault()
    const title = streamTitle(input.value)
    if (!title) {
      input.setAttribute('aria-invalid','true')
      error.textContent = 'Use a direct HTTPS link ending in .m3u8, .mpd or .mp4. Player pages won’t work.'
      error.hidden = false
      input.focus()
      input.select()
      return
    }
    close()
    play(title)
  })

  return {show, close, get open() { return dialog.open }}
}
