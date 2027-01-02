// Slow, browser-minted providers. They are never awaited on the fast path: the resolve
// answers with vidrock/vidlink and these fill the cache a few seconds later (the client
// re-requests and sees them).
import { makeProvider } from './embedpage.mjs';

const mk = (id, name, base, page, mode) => makeProvider({ id, name, base, server: 'main', page, mode });

// Use the same episode links as the catalogue. A generic Play button on a
// series page can start episode one, and a promoted /watch/ link can be unrelated.
const titlePath = c => c.type === 'tv'
  ? `/tv/${c.tmdbId}/${c.season}/${c.episode}`
  : `/movie/${c.tmdbId}`;

// Kaizoku defaults to the newest season. Wait for the previous list to
// disappear before using the same episode number in a different season.
async function kaizokuEpisode(page, ctx) {
  const control = page.getByRole('button', { name: /^Season \d+$/i }).first();
  if (!await control.isVisible()) return null;
  const season = 'Season ' + Number(ctx.season);
  const timeout = 2500;
  if ((await control.innerText({ timeout })).trim() !== season) {
    const first = page.getByRole('button', { name: /^E\d+\s+[–-]/ }).first();
    const previous = await first.getAttribute('aria-label', { timeout });
    if (!previous) return null;
    await control.click({ timeout });
    await page.getByRole('menuitem', { name: new RegExp('^' + season + '\\b') }).click({ timeout });
    await page.getByRole('button', { name: previous, exact: true }).first().waitFor({ state:'hidden', timeout });
    if ((await control.innerText({ timeout })).trim() !== season) return null;
  }
  return page.getByRole('button', { name: new RegExp('^E' + Number(ctx.episode) + '\\s+[–-]') }).first();
}

export const slowProviders = [
  // 4K moviebox master, one click
  mk('imovies', 'iMovies', 'https://imovies.st', (c) => c.type === 'tv'
    ? `https://imovies.st/watch/tv-${c.tmdbId}-${c.season}-${c.episode}`
    : `https://imovies.st/watch/movie-${c.tmdbId}`),
  mk('cinejoy', 'Cinejoy', 'https://cinejoy.pk', c => 'https://cinejoy.pk/watch' + titlePath(c), 'watch'),
  mk('movy', 'Movy', 'https://www.movy.sc', c => 'https://www.movy.sc' + titlePath(c), 'title'),
  makeProvider({
    id:'kaizoku', name:'Kaizoku', base:'https://kaizoku.site', mode:'title',
    page: c => c.type === 'tv' ? `https://kaizoku.site/show/${c.tmdbId}` : 'https://kaizoku.site' + titlePath(c),
    episodeButton: kaizokuEpisode,
  }),
  mk('vidfast', 'VidFast', 'https://vidfast.pro', (c) => c.type === 'tv'
    ? `https://vidfast.pro/tv/${c.tmdbId}/${c.season}/${c.episode}`
    : `https://vidfast.pro/movie/${c.tmdbId}`),
  mk('videasy', 'Videasy', 'https://videasy.to', (c) => c.type === 'tv'
    ? `https://videasy.to/tv/${c.tmdbId}/${c.season}/${c.episode}`
    : `https://videasy.to/movie/${c.tmdbId}`),
  mk('vixsrc', 'VixSrc', 'https://vixsrc.to', (c) => c.type === 'tv'
    ? `https://vixsrc.to/tv/${c.tmdbId}/${c.season}/${c.episode}`
    : `https://vixsrc.to/movie/${c.tmdbId}`),
  mk('vidspark', 'VidSpark', 'https://vidspark.to', (c) => c.type === 'tv'
    ? `https://vidspark.to/tv/${c.tmdbId}/${c.season}/${c.episode}`
    : `https://vidspark.to/movie/${c.tmdbId}`),
  mk('rivestream', 'RiveStream', 'https://rivestream.org', (c) => c.type === 'tv'
    ? `https://rivestream.org/watch?type=tv&id=${c.tmdbId}&season=${c.season}&episode=${c.episode}`
    : `https://rivestream.org/watch?type=movie&id=${c.tmdbId}`),
];
