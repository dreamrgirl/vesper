// Slow, browser-minted providers. They are never awaited on the fast path: the resolve
// answers with vidrock/vidlink and these fill the cache a few seconds later (the client
// re-requests and sees them).
import { makeProvider } from './embedpage.mjs';

const mk = (id, name, base, page) => makeProvider({ id, name, base, server: 'main', page });

export const slowProviders = [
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
