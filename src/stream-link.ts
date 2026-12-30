import type { LocalTitle } from './catalog.ts'

export interface StreamLink {
  url: string
  kind: 'hls' | 'dash' | 'file'
}

// No relative URLs, inline credentials, custom schemes or plain HTTP to remote
// servers. Loopback lets a viewer use their own local media server.
export function directUrl(value: unknown) {
  if (typeof value !== 'string') return
  const raw = value.trim()
  if (!/^https?:\/\//i.test(raw) || /[\s\\\u0000-\u001f\u007f]/.test(raw)) return
  try {
    const url = new URL(raw)
    if (url.username || url.password || /\.html?$/i.test(url.pathname)) return
    if (url.protocol !== 'https:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) return
    return url
  } catch { return }
}

// The generic title keeps filenames, signed paths and query parameters out of
// the UI. Never register this temporary title in the library or watch history.
export function streamTitle(value: string): LocalTitle | undefined {
  const url = directUrl(value)
  if (!url) return
  const ext = /\.(m3u8|mpd|mp4)$/i.exec(url.pathname)?.[1]?.toLowerCase()
  if (!ext) return
  const kind = ext === 'm3u8' ? 'hls' : ext === 'mpd' ? 'dash' : 'file'
  const title = kind === 'file' ? 'MP4 video' : kind.toUpperCase() + ' stream'
  return {local:true,id:'stream',type:'movie',title,genre:'',summary:'',stream:{kind,url:url.href}}
}
