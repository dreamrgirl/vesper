const icons = {
  mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3"/>',
  micOff: '<path d="M9 5a3 3 0 0 1 6 0v5M9 9v3a3 3 0 0 0 5 2m-9-4v2a7 7 0 0 0 12 5m2-4v-3m-7 9v3M3 3l18 18"/>',
  camera: '<rect x="2" y="5" width="14" height="14" rx="3"/><path d="m16 10 5-3.5a.6.6 0 0 1 1 .5v10a.6.6 0 0 1-1 .5L16 14"/>',
  cameraOff: '<path d="M10 5h3a3 3 0 0 1 3 3v2l5-3.5a.6.6 0 0 1 1 .5v10l-6-4M5 5a3 3 0 0 0-3 3v8a3 3 0 0 0 3 3h8a3 3 0 0 0 2.8-2M3 3l18 18"/>',
  callEnd: '<path fill="currentColor" stroke="none" d="M.8 13.2c4.9-7.4 17.5-7.4 22.4 0 .5.8.4 1.7-.4 2.3l-3.5 2.1a1.4 1.4 0 0 1-1.9-.4l-1-2.8a1.6 1.6 0 0 0-1.1-1C13.1 13 11 13 8.7 13.4a1.6 1.6 0 0 0-1.1 1l-1 2.8a1.4 1.4 0 0 1-1.9.4l-3.5-2.1c-.8-.6-.9-1.5-.4-2.3Z"/>',
  holdMic: '<rect x="4" y="2" width="5.5" height="11" rx="2.75"/><path d="M1.5 9v1.5a5.25 5.25 0 0 0 10.5 0V9M6.75 16v4M4.5 20h4.2"/><path d="m15.5 22-3.6-5a1.2 1.2 0 0 1 1.8-1.5l1.8 1.6V9.5a1.3 1.3 0 0 1 2.6 0v4.1l3.2 1.1c1 .3 1.3 1 1.2 2L22 22Z" fill="none" stroke-width="1.6"/>',
  sliders: '<path d="M3 6h6m4 0h8M3 12h12m4 0h2M3 18h2m4 0h12"/><circle cx="11" cy="6" r="2"/><circle cx="17" cy="12" r="2"/><circle cx="7" cy="18" r="2"/>',
  tuck: '<path d="M20 4v16M3 12h12m-5-5 5 5-5 5"/>',
  pin: '<path d="m14 3 7 7-3 1-4 4v4l-9-9h4l4-4 1-3ZM9.5 14.5 3 21"/>',
  dialogue: '<path d="M4 16.5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-5.5 4V16.5z"/><path d="M6.5 9v2m3.7-4v6m3.6-5v4m3.7-3v2"/>',
  volume: '<path d="M2 9h4l5.5-4.5v15L6 15H2zM15 12h7m-3.5-3.5v7"/>',
  people: '<circle cx="9" cy="7.5" r="3.7"/><path d="M1.8 20v-1.2c0-3 3.2-5 7.2-5s7.2 2 7.2 5V20M15.6 4.1a3.6 3.6 0 0 1 0 6.9m2.3 3.3c2.5.6 4.3 2.1 4.3 4.5V20"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2.5"/><path d="M16 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2"/>',
  link: '<path d="m9 15 6-6M8.1 10.2l-3.6 3.6a4 4 0 0 0 5.7 5.7l3.6-3.6m-3.6-7.8 3.6-3.6a4 4 0 0 1 5.7 5.7l-3.6 3.6"/>',
  share: '<path d="M12 15V2m-5 5 5-5 5 5M7 10H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-2"/>',
  play: '<path fill="currentColor" stroke="none" d="M5 3.25a1.5 1.5 0 0 1 2.27-1.28l14.1 8.74a1.52 1.52 0 0 1 0 2.58l-14.1 8.74A1.5 1.5 0 0 1 5 20.75Z"/>',
  pause: '<path fill="currentColor" stroke="none" d="M4 2h6v20H4zm10 0h6v20h-6z"/>',
  search: '<circle cx="10.5" cy="10.5" r="7.65"/><path d="m16.2 16.2 5.5 5.5"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  close: '<path d="m5 5 14 14M5 19 19 5"/>',
  info: '<circle cx="12" cy="12" r="9.65"/><path d="M12 11v5.5"/><circle cx="12" cy="7.5" r=".5" fill="currentColor"/>',
  folder: '<path d="M2 18V5.7A1.7 1.7 0 0 1 3.7 4h5L11 6.5h8A1.5 1.5 0 0 1 20.5 8v2M2 18l2.8-7a1.6 1.6 0 0 1 1.5-1H21a1 1 0 0 1 1 1.3l-2.7 7.2A2.3 2.3 0 0 1 17 20H4a2 2 0 0 1-2-2Z"/>',
  right: '<path d="m9 4 8 8-8 8"/>',
  left: '<path d="m15 4-8 8 8 8"/>',
  down: '<path d="m5 9 7 7 7-7"/>',
  back: '<path d="M21.5 12H2.8m8.3-8.3L2.8 12l8.3 8.3"/>',
  next: '<path fill="currentColor" stroke="none" d="M3 3.7a1.1 1.1 0 0 1 1.72-.9l11.8 8.3a1.1 1.1 0 0 1 0 1.8l-11.8 8.3A1.1 1.1 0 0 1 3 20.3zM18.5 3H22v18h-3.5z"/>',
  speaker: '<path d="M2 9h4l5.4-4.8v15.6L6 15H2z" fill="currentColor"/><path d="M15 8c2.3 2.4 2.3 5.6 0 8m3.2-11.2a10 10 0 0 1 0 14.4"/>',
  mute: '<path d="M2 9h4l5.4-4.8v15.6L6 15H2z" fill="currentColor"/><path d="m16 9 6 6m-6 0 6-6"/>',
  captions: '<path d="M3 3.7h18a1 1 0 0 1 1 1V17a1 1 0 0 1-1 1h-6.4L12 21l-2.6-3H3a1 1 0 0 1-1-1V4.7a1 1 0 0 1 1-1Z"/><path d="M5.7 9h3.4m3.2 0h6M5.7 13h6m3.2 0h3.4"/>',
  audio: '<path d="M3 15v-4a9 9 0 1 1 18 0v4"/><rect x="2" y="11" width="5" height="9" rx="1.7"/><rect x="17" y="11" width="5" height="9" rx="1.7"/>',
  quality: '<rect x="2" y="4" width="20" height="16" rx="2.3"/><path d="M6 9v6m4-6v6m-4-3h4m3.5-3v6H15a3 3 0 1 0 0-6z" stroke-width="1.55"/>',
  speed: '<path d="M4.2 18.5a10 10 0 1 1 15.6 0M12 15l5-7M5 12h1m1.5-4.5.7.7M12 6v1m6 5h1"/><circle cx="12" cy="15" r="1.45" fill="currentColor"/>',
  pip: '<rect x="2" y="4.5" width="20" height="15" rx="1.5"/><path fill="currentColor" stroke="none" d="M11.5 11H20v6.5h-8.5z"/>',
  expand: '<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/>',
  shrink: '<path d="M3 9h6V3m6 0v6h6m0 6h-6v6m-6 0v-6H3"/>',
  episodes: '<rect x="3" y="8.7" width="18" height="12.2" rx="1.65"/><path d="M5.3 5.5h13.4M7.7 2.3h8.6"/>',
  replay: '<path d="M3.7 10a8.8 8.8 0 1 1 .5 6.3M3.6 4.6V10h5.5"/>',
  keyboard: '<rect x="1.5" y="5" width="21" height="14" rx="2"/><path d="M5 9h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1M5 12h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1M8.5 15h7"/>',
  video: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m10 9 5 3-5 3z"/>',
  bin: '<path d="M4 6.5h16m-14 0 1 14h10l1-14M9 6V3h6v3m-5 4v7m4-7v7"/>',
  rewind: '',
  forward: '',
}
const arc = '<path d="M8.5 1 4.7 4.5 8.5 8M5.5 4.5h7a8.9 8.9 0 1 1-9 9" stroke-width="1.85"/>'
const ten = '<path d="m7.7 11.8 1.6-1.2v5.9m7-3c0 2.2-.8 3.1-2.05 3.1s-2.05-.9-2.05-3.1.8-3.1 2.05-3.1 2.05.9 2.05 3.1Z" stroke-width="1.4"/>'
icons.rewind = arc + ten
icons.forward = '<g transform="translate(24 0) scale(-1 1)">' + arc + '</g>' + ten

export type Icon = keyof typeof icons
export function icon(name: Icon) {
  return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8">' + icons[name] + '</svg>'
}

export const logo = `<svg class="wordmark" viewBox="0 0 159 44" aria-hidden="true" fill="currentColor">
  <path d="M0 1h9.4l4.8 28L19.3 1h9.2l-9 40.2-10.8 1.3Z"/>
  <path d="M31 1h21v7.2H39.3v8.1H49v7.2h-9.7v8.6L52 31v7.6L31 40.2Z"/>
  <path d="M57 38.4v-7.8c4.6.3 8.6.2 11.4-.3v-6.7l-7.3-2.9c-3.5-1.3-5-3.4-5-6.8V8.5C56.1 3 58.7 1 64 1h12v7.4H64.5V14l7.4 3c3.6 1.5 5 3.5 5 7.1v6.1c0 5.3-2.6 7.5-7.5 7.7Z"/>
  <path fill-rule="evenodd" d="M81 1h14.2c5.4 0 8.3 2.4 8.3 7.5v8.8c0 5.3-2.7 7.5-8 7.5h-6.1V38l-8.4-.2Zm8.4 7.2v9.6h5.7V8.2Z"/>
  <path d="M107.5 1h21.1v7.2H116v8h10.1v7.4H116v7.9l12.6.8V40l-21.1-1.4Z"/>
  <path fill-rule="evenodd" d="M133 1h15c5.9 0 8.2 2.8 8.2 8.2v9c0 3.8-1.5 5.9-4.7 7l7 17.5-9.5-1.1-5.7-16-1.9-.1v15.4l-8.4-.6Zm8.4 7.4V18h6.2V8.4Z"/>
</svg>`
