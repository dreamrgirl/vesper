import { expect } from '@playwright/test'
import { sources, tracks } from './service.mjs'
import { button, current, paused, play, ready, video } from './party-helpers.mjs'

// Older Render builds report five background providers, current ones nine.
export const legacy = ['VidFast','Videasy','VixSrc','VidSpark','RiveStream']
export const names = ['iMovies','Cinejoy','Movy','Kaizoku',...legacy]
export const status = (checked,unavailable=[],list=legacy) => ({checked,pending:list.slice(checked),unavailable})
export const low = {...sources[2],key:'early',width:1280,height:720,play_url:'/media/original720.mp4'}
// A number picks one of the five legacy providers, a string any provider by name.
export const extra = (who,overrides={}) => {
  const name = typeof who === 'number' ? legacy[who] : who
  return {...sources[2],key:name+':main',provider:name.toLowerCase(),providerName:undefined,server:'main',...overrides}
}

// The first stream plays immediately. No source requests can restart the
// resolver, drop captions, unpause the viewer or load an unselected dub.
export async function checkProviders(page,server,url,list=names) {
  const start=server.calls.length
  const gates=list.map(()=>Promise.withResolvers())
  const upTo=name=>gates.slice(0,list.indexOf(name)+1).forEach(g=>g.resolve())
  const unavailable=['Cinejoy','Kaizoku','Videasy']
  server.config.original='en'
  server.config.resolve=async (_,query)=>{
    if (!query.has('after')) return {streams:[low],captions:tracks,source_status:status(0,[],list)}
    const i=Number(query.get('after'))
    await gates[i].promise
    const name=list[i]
    const entries={
      iMovies:[extra(name,{language:'Hindi',language_code:'hi',original:false,play_url:'/media/cinema.mp4'})],
      Movy:[extra(name,{language:null,language_code:null,original:null,play_url:'/media/secondary.mp4'})],
      VidFast:[extra(name,{language:'Tamil',language_code:'ta',original:false,play_url:'/media/cinema.mp4'})],
      VixSrc:[extra(name,{bandwidth:2150000})],
      VidSpark:[extra(name,{language:null,language_code:null,original:null,play_url:'/media/secondary.mp4'})],
      RiveStream:[extra(name,{width:1920,height:800,play_url:'/media/cinema.mp4'})],
    }
    return {streams:entries[name]??[],source_status:status(i+1,unavailable.filter(n=>list.indexOf(n)>=0&&list.indexOf(n)<=i),list)}
  }
  try {
    await page.goto(url)
    await page.locator('#enter').click()
    await play(page)
    await ready(page)
    expect(await video(page).evaluate(v=>v.videoHeight)).toBe(720)
    await page.keyboard.press('k')
    await page.keyboard.press('3')
    await expect.poll(()=>current(page)).toBeGreaterThan(9)
    const at=await current(page)
    await page.keyboard.press('a')
    const options=page.locator('#options')
    for(const name of list) await expect(options).toContainText(name)
    await expect(options).toContainText('Checking providers')
    upTo('VidFast')
    await expect(options.getByRole('button',{name:/VidFast/})).toContainText('Tamil · Dub')
    if(list.includes('iMovies')) await expect(options.getByRole('button',{name:/iMovies/})).toContainText('Hindi · Dub')
    expect(await video(page).evaluate(v=>v.videoHeight)).toBe(720)
    upTo('Videasy')
    await expect(options).toContainText('No source found')
    upTo('VixSrc')
    await expect.poll(()=>video(page).evaluate(v=>v.videoHeight),{timeout:12000}).toBe(1080)
    await ready(page,false)
    await expect.poll(async()=>Math.abs(await current(page)-at)).toBeLessThan(.5)
    await expect(options.locator('button[aria-pressed=true]')).toContainText('VixSrc')
    await expect(options.locator('button[aria-pressed=true]')).toContainText('2.1 Mbps')
    upTo(list.at(-1))
    await expect(options).not.toContainText('Checking providers')
    if(list.includes('Movy')) await expect(options.getByRole('button',{name:/Movy/})).toContainText('Unknown language')
    await expect(options.getByRole('button',{name:/VidSpark/})).toContainText('Unknown language')
    await expect(options.getByRole('button',{name:/RiveStream/})).toContainText('English · Original')
    await expect(options.locator('button[aria-pressed=true]')).toContainText('VixSrc')
    await expect(page.locator('.captions')).toContainText('The first time')
    const calls=server.calls.slice(start)
    expect(calls.filter(c=>c.path==='/api/resolve').map(c=>c.query.after)).toEqual([undefined,...list.keys().map(String)])
    expect(calls.some(c=>c.path==='/media/cinema.mp4'||c.path==='/media/secondary.mp4')).toBe(false)
    await page.keyboard.press('Escape')
    await button(page,'back').click()
    await expect(page.locator('#player')).toBeHidden()
  } finally {gates.forEach(g=>g.resolve())}
}

// Mixed responses can include provider web pages alongside playable media.
// Only the media should reach the player, with the original controls intact.
export async function checkDenied(page,server,url) {
  server.config.original='en'
  server.config.resolve=()=>({
    streams:[low,extra(0,{kind:'iframe',play_url:'/watch/1'}),
      extra(0,{kind:'file',play_url:'/player.html?title=1'})],
    captions:tracks,viewer_url:'/watch/1',
    source_status:{...status(5,['VidFast','Videasy','VixSrc']),issues:{
      VidFast:'http_403',Videasy:'timeout',VixSrc:'https://invalid.example/private?secret=notpublic',
    }},
  })
  await page.goto(url)
  await page.locator('#enter').click()
  await play(page)
  await ready(page)
  const player=page.locator('#player')
  const at=await current(page)
  await page.keyboard.press('a')
  const menu=page.locator('#options')
  await expect(menu.locator('.providers').filter({hasText:'Server access denied'})).toContainText('VidFast')
  await expect(menu).toContainText('Request timed out')
  await expect(menu).not.toContainText('notpublic')
  await expect(menu.locator('button[aria-pressed=true]')).toContainText('English · Original')
  await expect(menu.locator('[data-do^=source-]')).toHaveCount(1)
  await expect(player.locator('a,iframe,object,embed')).toHaveCount(0)
  await expect(player.locator('video')).toHaveCount(1)
  await expect.poll(()=>current(page)).toBeGreaterThan(at+.2)
  expect(await paused(page)).toBe(false)
  expect(server.calls.some(c=>c.path==='/watch/1'||c.path==='/player.html')).toBe(false)
  await page.keyboard.press('Escape')
  await page.keyboard.press('k')
  await ready(page,false)
  await button(page,'back').click()
  await expect(player).toBeHidden()
}
