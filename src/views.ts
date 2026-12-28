import { type Title, type Episode, epCode, seasons, lengthLabel, sameEpisode, titleKey, tmdb } from './catalog.ts'
import { getPosition, inProgress, inList, resumeEpisode } from './history.ts'
import { esc } from './utils.ts'
import { type Icon, icon } from './icons.ts'

export function round(action: string, label: string, glyph: Icon, extra = '') {
  return `<button class="round" data-action="${action}" aria-label="${esc(label)}" title="${esc(label)}" ${extra}>${icon(glyph)}</button>`
}

export function listButton(t: Title) {
  const label = inList(t) ? 'Remove from My List' : 'Add to My List'
  return round('save', label, inList(t) ? 'check' : 'plus', 'aria-pressed="' + inList(t) + '"')
}

function titleArt(t: Title) { return esc(t.title) }
function playButton(t: Title) {
  const resume = inProgress(t)
  const episode = resumeEpisode(t)
  const label = resume && episode ? (resume.elapsed > 0 ? 'Resume' : 'Play') + '<span class="episode-code"> ' + epCode(episode) + '</span>'
    : resume?.elapsed ? 'Resume' : 'Play'
  return `<button class="action primary" data-action="play">${icon('play')}<span>${label}</span></button>`
}

function meta(t: Title) {
  return `<p class="meta">${[t.year, lengthLabel(t), t.genre].filter(Boolean).map(item => '<span>' + esc(String(item)) + '</span>').join('')}</p>`
}

export function hero(t: Title) {
  const image = tmdb(t.backdrop,'w1280') || tmdb(t.poster,'w780')
  return `<section class="feature" data-id="${esc(titleKey(t))}" aria-label="Featured title">
    ${image ? '<img class="backdrop" src="' + image + '" alt="" fetchpriority="high">' : ''}
    <div class="feature-copy">
      <h1 class="${t.title.length > 28 ? 'long' : ''}">${titleArt(t)}</h1>
      ${meta(t)}
      <p class="summary">${esc(t.summary)}</p>
      <div class="cta">
        ${playButton(t)}
        <button data-action="info" class="action secondary">${icon('info')}More Info</button>
        ${listButton(t)}
      </div>
    </div>
    ${t.rating ? '<div class="score" aria-label="TMDB rating ' + t.rating + ' out of 10">★ ' + t.rating.toFixed(1) + '</div>' : ''}
  </section>`
}

export function tile(t: Title, resume = false, poster = false) {
  const savedPos = inProgress(t)
  const ep = resumeEpisode(t)
  const title = esc(t.title)
  const portrait = !!(poster && !t.local && tmdb(t.poster,'w342'))
  const image = t.local ? t.thumbnail : portrait ? tmdb(t.poster,'w342') : tmdb(t.backdrop,'w500') || tmdb(t.poster,'w342')
  const cover = image ? `<img loading="lazy" decoding="async" alt="" src="${image}">` : icon('video')
  const label = `<span class="tile-label">${titleArt(t)}</span>`
  const bar = resume && savedPos?.duration ? `<span class="progress"><i style="width:${savedPos.elapsed / savedPos.duration * 100}%"></i></span>` : ''
  return `<article class="tile${t.local ? ' local' : ''}${portrait ? ' poster' : ''}" data-id="${esc(titleKey(t))}">
    <div class="cover">
      <button class="tile-play" data-action="play" aria-label="${savedPos?.elapsed ? 'Resume' : 'Play'} ${title}">
        ${cover}${label}<span class="peek-play">${icon('play')}</span>
      </button>
      <div class="tile-tools">
        ${resume ? round('forget', 'Remove from Continue Watching', 'close') : listButton(t)}
        ${round('info', 'More info about ' + t.title, 'info')}
      </div>
    </div>
    ${poster ? '<p class="grid-title">' + title + '</p>' : ''}
    ${bar}
    ${resume ? `<p class="resume-label">${ep ? epCode(ep) + '  ' + esc(ep.title) : title}</p>` : ''}
  </article>`
}

export function rail(heading: string, titles: Title[], resume = false) {
  if (!titles.length) return ''
  return `<section class="shelf" aria-label="${esc(heading)}">
    <h2>${esc(heading)}</h2>
    <div class="shelf-body">
      <div class="rail" tabindex="-1">${titles.map(t => tile(t, resume)).join('')}</div>
      <button class="row-arrow prev" data-action="prev" hidden aria-label="Previous titles in ${esc(heading)}">${icon('left')}</button>
      <button class="row-arrow next" data-action="next" hidden aria-label="More titles in ${esc(heading)}">${icon('right')}</button>
    </div>
  </section>`
}

export function seasonPicker(t: Title, season: number) {
  const options = seasons(t)
  if (options.length < 2) return '<span class="one-season">Season ' + season + '</span>'
  return `<label class="seasons">
    <select aria-label="Season">${options.map(s =>
      `<option value="${s}"${s === season ? ' selected' : ''}>Season ${s}</option>`).join('')}</select>${icon('down')}
  </label>`
}
export function episodeRows(t: Title, season: number, active?: Episode) {
  if (!t.local && !t.loadedSeasons?.has(season)) return '<p class="season-status" role="status">Loading episodes…</p>'
  const entries = (t.episodes ?? []).filter(e => e.season === season)
  if (!entries.length) return '<p class="season-status">No episodes available.</p>'
  return entries.map(ep => {
    const pos = getPosition(t, ep)
    const pct = pos?.duration ? 100 * pos.elapsed / pos.duration : 0
    const image = t.local ? t.thumbnail : tmdb(ep.still,'w342') || tmdb(t.backdrop,'w500')
    const selected = sameEpisode(active, ep)
    return `<button class="episode" data-action="episode" data-season="${season}" data-number="${ep.number}"
      ${selected ? 'aria-current="true"' : ''} aria-label="${selected ? 'Playing' : 'Play'} ${epCode(ep)} ${esc(ep.title)}">
      <span class="ep-num">${ep.number}</span>
      <span class="ep-thumb">${image ? `<img loading="lazy" alt="" src="${image}">` : ''}
        <span>${icon(selected ? 'speaker' : 'play')}</span>
        ${pct ? `<i style="width:${pct}%"></i>` : ''}
      </span>
      <span class="ep-copy"><b>${esc(ep.title)}</b>
        ${ep.summary ? `<span>${esc(ep.summary)}</span>` : ''}
      </span>
      ${ep.minutes ? `<span class="ep-length">${ep.minutes}m</span>` : ''}
    </button>`
  }).join('')
}

export function detail(t: Title) {
  const ep = resumeEpisode(t)
  const image = t.local ? t.thumbnail : tmdb(t.backdrop,'w1280') || tmdb(t.poster,'w500')
  return `<article data-id="${esc(titleKey(t))}">
    <div class="detail-art">
      ${image ? `<img src="${image}" alt="">` : ''}
      <div class="detail-text">
        <h2 id="info-title">${titleArt(t)}</h2>
        <div class="cta">${playButton(t)}${listButton(t)}
        ${inProgress(t)?.elapsed ? round('restart', 'Play from the beginning', 'replay') : ''}</div>
      </div>
    </div>
    <div class="details-body">
      <div class="info-line">${meta(t)}${t.rating ? '<span class="rating">★ ' + t.rating.toFixed(1) + '</span>' : ''}</div>
      <p>${esc(t.summary)}</p>
      ${inProgress(t) ? '<button class="remove-progress" data-action="forget">Remove from Continue Watching</button>' : ''}
      ${ep ? `<section class="episode-list">
        <div class="list-heading"><h3>Episodes</h3>${seasonPicker(t, ep.season)}</div>
        <div class="ep-rows">${episodeRows(t, ep.season)}</div>
      </section>` : ''}
    </div>
    ${round('close', 'Close details', 'close', 'autofocus')}
  </article>`
}
