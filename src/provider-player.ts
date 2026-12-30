import type { Episode, Title } from './catalog.ts'

// An ordinary user-initiated link to the published viewer. Never accept a
// destination or a query string supplied by a remote resolver.
export function vidFastLink(title: Title, episode: Episode | undefined, at: number) {
  if (title.local || (title.type !== 'movie' && title.type !== 'tv') ||
      !Number.isSafeInteger(title.id) || title.id <= 0) return
  let path = '/movie/' + title.id
  if (title.type === 'tv') {
    if (!episode || !Number.isSafeInteger(episode.season) || episode.season < 0 ||
        !Number.isSafeInteger(episode.number) || episode.number < 1) return
    path = '/tv/' + title.id + '/' + episode.season + '/' + episode.number
  }
  const url = new URL(path,'https://vidfast.vc')
  if (Number.isFinite(at) && at >= 1) url.searchParams.set('startAt',String(Math.floor(at)))
  return url.href
}

export function providerIssue(code?: string) {
  if (code === 'http_401' || code === 'http_403') return 'Server access denied'
  if (code === 'http_429') return 'Request limit reached'
  if (code === 'timeout') return 'Request timed out'
  if (code === 'busy') return 'Server busy'
  if (code === 'browser_unavailable') return 'Server browser unavailable'
  if (code === 'navigation_failed' || code === 'player_error' || code?.startsWith('http_')) return 'Provider unavailable'
  return 'No source found'
}
