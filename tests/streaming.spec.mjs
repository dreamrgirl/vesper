import { test, expect } from './browser.mjs'
import { sources, tracks, pause } from './service.mjs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const app=pathToFileURL(resolve('release/Vesper.html')).href
const video = page => page.locator('#player video')
const feature = page => page.locator('.feature .primary')
const button = (page,key) => page.locator('#player [data-do="'+key+'"]:visible').first()
const timeline = page => video(page).evaluate(v=>({at:v.currentTime,height:v.videoHeight,paused:v.paused,ready:v.readyState,rate:v.playbackRate,muted:v.muted}))
const start = async (page,play=true) => {
  await page.goto(app)
  await page.locator('#enter').click()
  await expect(feature(page)).toBeVisible()
  if (play) await feature(page).click()
}
const ready = async page => {
  await expect.poll(async () => (await timeline(page)).ready,{timeout:17000}).toBeGreaterThanOrEqual(2)
  await expect.poll(async () => (await timeline(page)).at,{timeout:8500}).toBeGreaterThan(.2)
}
const open = async (page,menu) => {
  await page.mouse.move(30,80)
  await button(page,menu).click()
  await expect(page.locator('#options')).toBeVisible()
}
const requests = (server,path) => server.calls.filter(c=>c.path===path)
const issues = new WeakMap()
test.beforeEach(async({page})=>{
  const errors=[]
  issues.set(page,errors)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',req=>{if (req.url().includes('upstream.invalid')) errors.push('Unproxied request')})
})
test.afterEach(async({page})=>expect(issues.get(page)).toEqual([]))

test('HLS → DASH → progressive MP4 → HLS preserves paused time, speed, volume and captions',async({page,server})=>{
  await start(page)
  await ready(page)
  expect(requests(server,'/api/resolve')[0].query).toEqual({type:'tv',tmdb:'1',season:'1',episode:'1',orig:'en'})
  expect(requests(server,'/media/master.m3u8')[0].raw).toContain('token=abc%2Bdef')
  await expect(page.locator('.captions')).toContainText('first time')
  await page.keyboard.press('Space')
  await page.keyboard.press('m')
  await open(page,'speed')
  await button(page,'rate-1.5').click()
  await page.keyboard.press('3')
  const at=(await timeline(page)).at
  expect(at).toBeGreaterThan(10)
  for (const [index,path] of [[1,'/media/manifest.mpd'],[2,'/media/fullhd.mp4'],[0,'/media/master.m3u8']]) {
    const before=requests(server,path).length
    await open(page,'audio')
    await expect(page.locator('#options')).toContainText('English · Original')
    await expect(page.locator('#options')).toContainText('Tamil · Dub')
    await button(page,'source-'+index).click()
    await expect.poll(()=>requests(server,path).length).toBeGreaterThan(before)
    await expect.poll(async()=>(await timeline(page)).ready,{timeout:13000}).toBeGreaterThanOrEqual(2)
    await expect.poll(async()=>Math.abs((await timeline(page)).at-at),{timeout:6500}).toBeLessThan(.45)
    const state=await timeline(page)
    expect(state.paused).toBe(true)
    expect(state.rate).toBe(1.5)
    expect(state.muted).toBe(true)
    expect(state.height).toBe(1080)
    await expect(page.locator('.captions')).toContainText('first time')
  }
  await page.keyboard.press('Space')
  await expect.poll(async()=>(await timeline(page)).at).toBeGreaterThan(at+.25)
  expect(server.calls.some(c=>c.path.endsWith('.m4s'))).toBe(true)
  expect(requests(server,'/media/fullhd.mp4').some(c=>c.range)).toBe(true)
})

for (const [key,index] of [['HLS',0],['DASH',1]]) {
  test(key+' changes actual adaptive representation and returns to Auto while playing',async({page,server})=>{
    server.config.original=sources[index].language_code
    server.config.resolve=()=>({streams:[sources[index]],captions:[]})
    await start(page)
    await ready(page)
    await page.keyboard.press('ArrowRight')
    const at=(await timeline(page)).at
    for (const height of [180,360]) {
      await open(page,'quality')
      await expect(button(page,'quality-'+height)).toBeVisible()
      await button(page,'quality-'+height).click()
      await expect.poll(async()=>(await timeline(page)).height,{timeout:13000}).toBe(height)
      expect((await timeline(page)).at).toBeGreaterThanOrEqual(at-.5)
      await expect.poll(async()=>(await timeline(page)).paused).toBe(false)
    }
    await open(page,'quality')
    await button(page,'quality-auto').click()
    await open(page,'quality')
    await expect(button(page,'quality-auto')).toHaveAttribute('aria-pressed','true')
    expect(requests(server,'/api/resolve')).toHaveLength(1)
  })
}

test('a height offered by a different server changes source without restarting playback',async({page,server})=>{
  const smaller={...sources[2],width:480,height:270,play_url:'/media/secondary.mp4'}
  server.config.resolve=()=>({streams:[sources[0],sources[1],smaller],captions:tracks})
  await start(page)
  await ready(page)
  await page.keyboard.press('ArrowRight')
  const at=(await timeline(page)).at
  await open(page,'quality')
  await button(page,'quality-270').click()
  await expect.poll(async()=>(await timeline(page)).height).toBe(270)
  await expect.poll(async()=>(await timeline(page)).at).toBeGreaterThan(at)
  await open(page,'audio')
  await expect(button(page,'source-2')).toHaveAttribute('aria-pressed','true')
  await button(page,'audio').click()
  await open(page,'quality')
  await button(page,'quality-auto').click()
  await expect.poll(()=>requests(server,'/media/master.m3u8').length).toBeGreaterThan(1)
  await expect.poll(async()=>(await timeline(page)).at).toBeGreaterThan(at)
})

test('HD playback starts with a Full HD segment before the provider measures the source',async({page,server})=>{
  const first={...sources[0],key:undefined,height:undefined,width:undefined}
  server.config.resolve=n=>n===1 ? {streams:[first],partial:true,wait_for_providers:true}
    : {streams:[{...first,height:1080,width:1920},sources[2]],partial:false,captions:tracks}
  await start(page)
  await ready(page)
  const segment=server.calls.find(c=>c.path.endsWith('.ts'))
  expect(segment?.path).toBe('/media/s0_000.ts')
  expect((await timeline(page)).height).toBe(1080)
  await expect.poll(()=>requests(server,'/api/resolve').length).toBe(2)
  expect(requests(server,'/api/resolve')[1].query.complete).toBe('1')
  await open(page,'audio')
  await expect(page.locator('#options .choice button')).toHaveCount(2)
  expect(requests(server,'/media/master.m3u8')).toHaveLength(1)
})

test('a stalled startup switches to a working server in the same language',async({page,server})=>{
  const blocked={...sources[2],key:'blocked',play_url:'/media/blocked.mp4'}
  server.config.resolve=()=>({streams:[blocked,sources[3],sources[2]],captions:tracks})
  const stalled=Promise.withResolvers()
  await page.route('**/media/blocked.mp4',async route=>{
    await stalled.promise
    await route.abort().catch(()=>{})
  })
  try {
    await start(page)
    await ready(page)
    expect(requests(server,'/media/fullhd.mp4').length).toBeGreaterThan(0)
    expect(requests(server,'/media/cinema.mp4')).toHaveLength(0)
  } finally {stalled.resolve()}
})

test('one partial retry after 1500 ms expands menus without interrupting playback or issuing another retry',async({page,server})=>{
  server.config.resolve=n=>({streams:n===1?[sources[2]]:[sources[2],sources[0]],captions:n===1?[]:tracks,partial:true})
  await start(page)
  await ready(page)
  await expect.poll(()=>requests(server,'/api/resolve').length).toBe(2)
  const [one,two] = requests(server,'/api/resolve')
  expect(two.time-one.time).toBeGreaterThanOrEqual(1450)
  expect(two.raw).toBe(one.raw)
  await expect(page.locator('.captions')).toContainText('first time')
  await open(page,'audio')
  await expect(page.locator('#options .choice button')).toHaveCount(2)
  await expect(button(page,'source-0')).toHaveAttribute('aria-pressed','true')
  await pause(1650)
  expect(requests(server,'/api/resolve')).toHaveLength(2)
  expect(requests(server,'/media/master.m3u8')).toHaveLength(0)
  expect((await timeline(page)).at).toBeGreaterThan(2.5)
})

test('empty partial waits for the final result, closing cancels the queued re-fetch',async({page,server})=>{
  server.config.resolve=n=>({streams:n===2?[sources[0]]:[],partial:n!==2})
  await start(page)
  await ready(page)
  expect(requests(server,'/api/resolve')).toHaveLength(2)
  await button(page,'next').click()
  await expect.poll(()=>requests(server,'/api/resolve').length).toBe(3)
  await button(page,'back').click()
  await expect(page.locator('#player')).toBeHidden()
  await pause(1800)
  expect(requests(server,'/api/resolve')).toHaveLength(3)
})

test('provider tracks are independent, timed and safe against stale responses or errors',async({page,server})=>{
  const original=server.config.sub
  server.config.sub=async key=>{
    if (key==='ta') await pause(620)
    if (key==='bad') return null
    return original(key)
  }
  server.config.resolve=()=>({streams:[sources[2]],captions:[...tracks,{source:'bad',url:'/api/sub?track=bad',language:'French'}]})
  await start(page)
  await ready(page)
  await expect(page.locator('.captions')).toContainText('first time')
  await open(page,'captions')
  await expect(button(page,'track-0')).toHaveText('English · VidLink')
  await expect(button(page,'track-2')).toHaveText('English · VidRock')
  await button(page,'track-1').click()
  await button(page,'track-2').click()
  await expect(page.locator('.captions')).toHaveText('Alternate caption.')
  await pause(800)
  await expect(page.locator('.captions')).toHaveText('Alternate caption.')
  await open(page,'captions')
  await button(page,'track-3').click()
  await expect(page.locator('.notice')).toContainText('Couldn’t load subtitles')
  await expect(page.locator('.captions')).toHaveText('Alternate caption.')
  await button(page,'track-1').click()
  await expect(page.locator('.captions')).toHaveText('வணக்கம்!')
  await open(page,'captions')
  await button(page,'cc-off').click()
  await expect(page.locator('.captions')).toBeEmpty()
  await page.keyboard.press('c')
  await expect(page.locator('.captions')).toHaveText('வணக்கம்!')
  await button(page,'next').click()
  await expect(page.locator('.now-playing')).toContainText('S1:E2')
  await expect(page.locator('.captions')).toHaveText('வணக்கம்!')
})

test('empty captions refresh once, show the empty state and still support local files',async({page,server})=>{
  server.config.resolve=()=>({streams:[sources[0]],captions:[]})
  await start(page)
  await ready(page)
  await open(page,'captions')
  await expect(page.locator('#options')).toContainText('No subtitles available')
  expect(requests(server,'/api/captions')).toHaveLength(1)
  await button(page,'captions').click()
  await open(page,'captions')
  expect(requests(server,'/api/captions')).toHaveLength(1)
  await page.locator('#sub-file').setInputFiles({name:'local.srt',mimeType:'text/plain',buffer:Buffer.from('1\n00:00:00,000 --> 00:00:35,000\nLoaded from disk')})
  await expect(page.locator('.captions')).toHaveText('Loaded from disk')
  await open(page,'captions')
  await expect(button(page,'cc-local')).toHaveAttribute('aria-pressed','true')
  await button(page,'captions').click()
  server.config.captions=()=>({captions:tracks,available:true})
  await button(page,'next').click()
  await ready(page)
  await open(page,'captions')
  await expect(button(page,'track-0')).toHaveText('English · VidLink')
  await expect(page.locator('.captions')).toContainText('first time')
})

test('bad first server falls back, empty results show Retry and never use the upstream URL',async({page,server})=>{
  server.config.resolve=n=> n===1?{streams:[{...sources[2],key:'bad',play_url:'/media/missing.mp4'},
    {...sources[3],language:'English',language_code:'en',original:true}]}
    :n===2?{streams:[{kind:'file',url:'https://upstream.invalid/direct'}]}:{streams:[sources[2]]}
  await start(page)
  await ready(page)
  expect(requests(server,'/media/missing.mp4').length).toBeGreaterThan(0)
  expect((await timeline(page)).height).toBe(800)
  await button(page,'next').click()
  await expect(page.locator('.error')).toContainText('No playable streams')
  await button(page,'retry').click()
  await ready(page)
  expect((await timeline(page)).height).toBe(1080)
  await expect(page.locator('.error')).toBeHidden()
})

test('search cancels stale results, paginates Browse, and keeps type-scoped cards and progress after reload',async({page,server})=>{
  const lookup = server.config.search
  server.config.search=async q=>{
    if (q==='slow') {await pause(800);return {results:[{title:'Wrong',type:'movie',id:723}]}}
    return lookup(q)
  }
  await start(page,false)
  await page.locator('.feature [data-action=save]').click()
  await page.locator('nav [data-page=movies]').click()
  await page.locator('[data-action=more]').click()
  await expect(page.locator('.tiles .tile')).toHaveCount(10)
  const film = page.locator('.tile[data-id="movie:1"]')
  await film.hover()
  await film.locator('[data-action=save]').click()
  await film.locator('[data-action=play]').click()
  await ready(page)
  await page.keyboard.press('ArrowRight')
  await button(page,'back').click()
  await expect(page.locator('#player')).toBeHidden()
  await page.locator('nav [data-page=list]').click()
  await expect(page.locator('.tiles .tile')).toHaveCount(2)
  await expect(page.locator('[data-id="movie:1"] .tile-play')).toHaveAccessibleName(/Resume/)
  await expect(page.locator('[data-id="tv:1"] .tile-play')).toHaveAccessibleName(/Play/)
  await page.keyboard.press('/')
  await page.locator('#query').fill('slow')
  await expect.poll(()=>requests(server,'/api/search').length).toBe(1)
  await page.locator('#query').fill('lookup')
  await expect(page.locator('.grid-title')).toHaveText('Lookup result')
  await pause(950)
  await expect(page.locator('.grid-title')).toHaveText('Lookup result')
  await page.locator('.tile-play').click()
  await ready(page)
  await page.keyboard.press('ArrowRight')
  await button(page,'back').click()
  await expect(page.locator('#player')).toBeHidden()
  await page.goto(app+'#home')
  await page.reload()
  await page.locator('#enter').click()
  await expect(page.locator('[aria-label="Continue Watching"] [data-id="movie:98"]')).toBeVisible()
  await page.locator('[aria-label="Continue Watching"] [data-id="movie:98"] .tile-play').click()
  await ready(page)
  expect((await timeline(page)).at).toBeGreaterThan(10)
  expect(requests(server,'/api/resolve').at(-1).query).toEqual({type:'movie',tmdb:'98',orig:'en'})
})

test('connection error can be retried, settings validate and save the endpoint',async({page,server})=>{
  const home=server.config.home
  server.config.home=()=>null
  await page.goto(app)
  await page.locator('#enter').click()
  await expect(page.locator('[role=alert]:visible')).toContainText('Can’t load titles')
  await page.locator('[data-action=settings]').click()
  await page.locator('#api-url').fill('file:///C:/untrusted')
  await page.locator('#connection [type=submit]').click()
  await expect(page.locator('#config-error')).toBeVisible()
  await page.locator('#cancel-settings').click()
  server.config.home=home
  await page.locator('[data-action=retry]').click()
  await expect(feature(page)).toBeVisible()
  await page.locator('#configure').click()
  await page.locator('#api-url').fill(server.base+'/')
  await page.locator('#connection [type=submit]').click()
  await page.locator('#enter').click()
  await expect(page.locator('.feature h1')).toHaveText('Season Test')
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('vesper.apiBase')))).toBe(server.base)
})

test('the next episode keeps a selected audio server when available',async({page,server})=>{
  await start(page)
  await ready(page)
  await open(page,'audio')
  await button(page,'source-3').click()
  await expect.poll(()=>requests(server,'/media/cinema.mp4').length).toBeGreaterThan(0)
  await ready(page)
  await button(page,'next').click()
  await expect(page.locator('.now-playing')).toContainText('S1:E2')
  await ready(page)
  await open(page,'audio')
  await expect(button(page,'source-3')).toHaveAttribute('aria-pressed','true')
  await expect(button(page,'source-3')).toContainText('French')
  expect(requests(server,'/api/resolve').at(-1).query.episode).toBe('2')
  expect(requests(server,'/media/master.m3u8')).toHaveLength(1)
})

test('playback starts before slow optional metadata arrives and later fills in the seasons',async({page,server})=>{
  server.config.metadataDelay = 3700
  await start(page)
  await expect.poll(()=>requests(server,'/api/resolve').length,{timeout:3100}).toBe(1)
  const elapsed = requests(server,'/api/resolve')[0].time - requests(server,'/api/title')[0].time
  expect(elapsed).toBeLessThan(2800)
  await ready(page)
  await open(page,'episodes')
  await expect(page.locator('#options select')).toHaveValue('1')
  await expect(page.locator('#options .episode')).toHaveCount(4)
  expect(requests(server,'/api/resolve')).toHaveLength(1)
})

test('rejected partial follow-up leaves the playing source intact',async({page,server})=>{
  server.config.resolve=n=>n===1?{streams:[sources[2]],partial:true}:null
  await start(page)
  await ready(page)
  await expect.poll(()=>requests(server,'/api/resolve').length).toBe(2)
  await expect.poll(async()=>(await timeline(page)).at).toBeGreaterThan(2)
  await expect(page.locator('.error')).toBeHidden()
  await expect(page.locator('.buffering')).toBeHidden()
})
