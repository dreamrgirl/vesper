export interface Cue { start: number, end: number, text: string, through: number }

const time = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/
function seconds(str: string) {
  const m = time.exec(str)
  if (!m || Number(m[2]) >= 60 || Number(m[3]) >= 60) return NaN
  return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number('0.' + m[4])
}

// Render plain text only, including for files with embedded HTML or ASS formatting.
function plain(str: string) {
  const entities: Record<string, string> = {
    amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', lrm: '\u200e', rlm: '\u200f',
  }
  return str.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>\n]*>|\{\\[^}]*\}/g, '')
    .replace(/&([a-z]+|#\d+|#x[\da-f]+);/gi, (all, id: string) => {
      if (id[0] !== '#') return entities[id] ?? all
      const n = id[1].toLowerCase() === 'x' ? parseInt(id.slice(2),16) : Number(id.slice(1))
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
    }).replace(/\\N/g, '\n').trim()
}

export function parseSubtitles(source: string) {
  const cues: Cue[] = []
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
  for (const block of text.split(/\n[ \t]*\n+/)) {
    const lines = block.trim().split('\n')
    if (/^(NOTE|STYLE|REGION|WEBVTT)(?:\s|$)/.test(lines[0])) continue
    const i = lines[0].includes('-->') ? 0 : 1
    const match = lines[i]?.trim().match(/^(\S+)\s*-->\s*(\S+)/)
    if (!match) continue
    const start = seconds(match[1]), end = seconds(match[2])
    const text = plain(lines.slice(i+1).join('\n'))
    if (start < end && text) cues.push({ start, end, text, through: end })
  }
  return indexCues(cues)
}

// Prefix maximum of end times lets a binary search find overlapping dialogue after a seek.
function indexCues(cues: Cue[]) {
  cues.sort((a,b) => a.start - b.start)
  let max = 0
  for (const cue of cues) {
    max = Math.max(max, cue.end)
    cue.through = max
  }
  return cues
}

export function cueFrame(cues: Cue[], t: number) {
  let lo = 0, hi = cues.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (cues[mid].start <= t) lo = mid + 1
    else hi = mid
  }
  const visible: string[] = []
  let nextChange = cues[lo]?.start ?? Infinity
  for (let i = lo - 1; i >= 0 && cues[i].through > t; i--) {
    if (cues[i].end > t) {
      visible.push(cues[i].text)
      nextChange = Math.min(nextChange, cues[i].end)
    }
  }
  return { text: visible.reverse().join('\n'), nextChange }
}

export function captionAt(cues: Cue[], t: number) {
  return cueFrame(cues,t).text
}

export async function readSubtitles(file: Blob) {
  if (file.size > 10 * 1024 * 1024) throw Error('Choose an SRT or WebVTT file smaller than 10 MB.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le'
    : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8'
  const cues = parseSubtitles(new TextDecoder(encoding).decode(bytes))
  if (!cues.length) throw Error('No timed captions found. Try a different SRT or WebVTT file.')
  return cues
}
