// Vite and the desktop host serve these two compressed modules as static assets.
// The single-file build embeds exactly the same bytes for file:// use.
const embedded: Partial<Record<'hls'|'dash',string>> = JSON.parse(document.getElementById('engines')?.textContent || '{}')
document.getElementById('engines')?.remove()

async function load<T>(name: 'hls'|'dash'): Promise<T> {
  const encoded = embedded[name]
  const data = encoded ? new Response(Uint8Array.from(atob(encoded), char => char.charCodeAt(0)))
    : await fetch('./engines/' + name + '.bin', {credentials:'omit'})
  if (!data.ok || !data.body) throw Error('Missing playback module')
  const bytes = data.body.pipeThrough(new DecompressionStream('gzip'))
  const script = await new Response(bytes,{headers:{'Content-Type':'text/javascript'}}).blob()
  const url = URL.createObjectURL(script)
  try { return await import(/* @vite-ignore */ url) as T }
  finally { URL.revokeObjectURL(url) }
}

let hls: Promise<typeof import('hls.js')> | undefined
let dash: Promise<typeof import('dashjs')> | undefined
export function hlsModule() {
  return hls ??= load<typeof import('hls.js')>('hls').catch(e => { hls = undefined; throw e })
}
export function dashModule() {
  return dash ??= load<typeof import('dashjs')>('dash').catch(e => { dash = undefined; throw e })
}
