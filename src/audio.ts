import type { Stream } from './api.ts'
import { languageCode, languageName, pixels } from '../server/languages.mjs'

export type AudioChoice = {language:string,server:string,provider:string}

// Never treat two unlabelled sources as the same language on failover.
export const language = (s: Stream) => s.language_code || (s.original ? 'original' : '?' + s.key)
export function audioChoice(s: Stream): AudioChoice {
  return {language:language(s),server:s.server,provider:s.providerName}
}

export function orderedSources(streams: Stream[]) {
  const rank = (s: Stream) => s.original === true ? 0 : s.original === false ? 1 : 2
  return streams.map((s,i) => ({s,i})).sort(({s:a},{s:b}) =>
    rank(a) - rank(b) || pixels(b) - pixels(a) || (b.bandwidth ?? 0) - (a.bandwidth ?? 0))
}

// Preserve a deliberate selection within a series. A new title always
// starts in its original language, even when the API returned the dub first.
export function initialSource(streams: Stream[], preferred?: AudioChoice) {
  const choices = orderedSources(streams)
  if (preferred && !preferred.language.startsWith('?')) {
    const matches = choices.filter(({s}) => language(s) === preferred.language)
    const match = matches.find(({s}) => s.server === preferred.server && s.providerName === preferred.provider) ?? matches[0]
    if (match) return match.i
  }
  return choices.find(({s}) => s.original === true)?.i ?? -1
}

export function trackCode(tag?: string | null, name?: string) {
  return languageCode(tag) || languageCode(name)
}

export function trackSource(source: Stream, code: string, original: string): Stream {
  return {...source, key:source.key + ':audio:' + code, language_code:code, language:languageName(code),
    original:original ? original === code : null}
}
