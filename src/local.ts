import type { Episode, LocalTitle as Title } from './catalog.ts'
import { positionKey } from './history.ts'

export const isSubtitle = (file: File) => /\.(?:srt|vtt)$/i.test(file.name)
export const isVideo = (file: File) => file.type.startsWith('video/') || /\.(?:mp4|m4v|webm|ogv|mov|mkv|avi)$/i.test(file.name)
export const videoTypes = 'video/*,.mp4,.m4v,.webm,.ogv,.mov,.mkv,.avi'
const basename = (name: string) => name.replace(/\.[^.]+$/, '')
const clean = (name: string) => name.replace(/[\s_.]+/g, ' ').replace(/^[\s-]+|[\s-]+$/g,'')
const key = (name: string) => name.toLowerCase().normalize('NFC')

export function parseFileName(name: string) {
  const base = basename(name)
  const match = base.match(/^(.*?)[ ._-]+(?:s(\d{1,3})[ ._-]*e(\d{1,4})|(\d{1,3})x(\d{1,4}))(?:[ ._-]+(.*))?$/i)
  if (!match) return { title: clean(base) || name }
  const season = Number(match[2] ?? match[4])
  const number = Number(match[3] ?? match[5])
  return { title: clean(match[1]) || 'Series', season, number,
    episode: clean(match[6] || '') || 'Episode ' + number }
}

export const subtitleFiles = new Map<string, File>()

export function importFiles(files: File[], library: Title[]) {
  const videos = files.filter(isVideo)
  const subtitles = files.filter(isSubtitle)
  const added = new Set<Title>()
  let first: { title: Title, ep?: Episode } | undefined
  for (const file of videos) {
    const parsed = parseFileName(file.name)
    const serial = parsed.number !== undefined
    const id = serial ? 'series/' + key(parsed.title) : 'movie/' + key(file.name) + '/' + file.size
    let t = library.find(item => item.id === id)
    if (!t) {
      t = { id, type: serial ? 'tv' : 'movie', title: parsed.title, local: true, genre: 'Local file', summary: file.name,
        episodes: serial ? [] : undefined }
      library.push(t)
    }
    added.add(t)
    let ep: Episode | undefined
    if (t.episodes && parsed.season !== undefined && parsed.number !== undefined) {
      const index = t.episodes.findIndex(e => e.season === parsed.season && e.number === parsed.number)
      ep = { season: parsed.season, number: parsed.number, title: parsed.episode!, file }
      if (index < 0) t.episodes.push(ep)
      else t.episodes[index] = ep
      t.episodes.sort((a,b) => a.season - b.season || a.number - b.number)
    } else t.file = file
    if (!first) first = { title: t, ep }
    const sub = subtitles.find(s => key(basename(s.name)) === key(basename(file.name)))
      ?? subtitles.find(s => key(basename(s.name)).startsWith(key(basename(file.name)) + '.'))
      ?? (videos.length === 1 && subtitles.length === 1 ? subtitles[0] : undefined)
    if (sub) subtitleFiles.set(positionKey(t, ep), sub)
  }
  for (const title of added) {
    if (title.episodes) title.summary = title.episodes.length + (title.episodes.length === 1 ? ' episode' : ' episodes') + ' on this device'
  }
  return { first, added: [...added], count: videos.length }
}

// A single, small frame is enough for the local shelf. Never read a movie into JS memory.
export async function thumbnail(file: File) {
  const video = document.createElement('video')
  const url = URL.createObjectURL(file)
  video.muted = true
  video.playsInline = true
  video.preload = 'metadata'
  try {
    return await new Promise<string | undefined>((resolve) => {
      const timeout = window.setTimeout(() => resolve(undefined), 6000)
      const finish = (value?: string) => { clearTimeout(timeout); resolve(value) }
      video.onerror = () => finish()
      video.onloadedmetadata = () => {
        if (!Number.isFinite(video.duration) || !video.videoWidth) return finish()
        video.currentTime = Math.min(video.duration * .18, 25)
      }
      video.onseeked = () => {
        const canvas = document.createElement('canvas')
        canvas.width = 416
        canvas.height = Math.round(canvas.width * video.videoHeight / video.videoWidth)
        if (canvas.height > 1280) return finish()
        const context = canvas.getContext('2d')
        if (!context) return finish()
        context.drawImage(video, 0, 0, canvas.width, canvas.height)
        canvas.toBlob(blob => finish(blob ? URL.createObjectURL(blob) : undefined), 'image/webp', .75)
      }
      video.src = url
    })
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}
