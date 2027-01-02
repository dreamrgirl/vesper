import { test, expect } from './browser.mjs'
import { checkDenied, checkProviders, legacy, names, low, extra, status } from './provider-check.mjs'
import { sources, pause, tracks } from './service.mjs'
import { button, current, play, ready, video } from './party-helpers.mjs'

const menu=page=>page.locator('#options')
const paths=server=>server.calls.map(c=>c.path)
async function open(page,server){
  await page.goto(server.base+'/vesper/')
  await page.locator('#enter').click()
  await play(page)
}

test('all nine providers update an open phone menu and only a better original can take over',async({page,server})=>{
  await page.setViewportSize({width:390,height:844})
  await checkProviders(page,server,server.base+'/vesper/')
})

test('an older server that reports five providers still updates the menu',async({page,server})=>{
  await page.setViewportSize({width:390,height:844})
  await checkProviders(page,server,server.base+'/vesper/',legacy)
})

test('new providers report their own refusals and stay inside Vesper',async({page,server})=>{
  await page.setViewportSize({width:390,height:844})
  server.config.resolve=()=>({
    streams:[low,extra('iMovies',{kind:'iframe',play_url:'/watch/1'})],
    source_status:{...status(9,['iMovies','Cinejoy','Movy','Kaizoku'],names),issues:{
      iMovies:'http_429',Cinejoy:'browser_unavailable',Movy:'busy',Kaizoku:'verification_error',
    }},
  })
  await open(page,server)
  await ready(page)
  await page.keyboard.press('a')
  const providers=menu(page).locator('.providers')
  await expect(providers.filter({hasText:'Request limit reached'})).toContainText('iMovies')
  await expect(providers.filter({hasText:'Server browser unavailable'})).toContainText('Cinejoy')
  await expect(providers.filter({hasText:'Server busy'})).toContainText('Movy')
  await expect(providers.filter({hasText:'Provider verification failed'})).toContainText('Kaizoku')
  await expect(menu(page).locator('[data-do^=source-]')).toHaveCount(1)
  await expect(page.locator('#player a,iframe,object,embed')).toHaveCount(0)
  expect(paths(server)).not.toContain('/watch/1')
})

test('a late original can rescue an empty initial result',async({page,server})=>{
  const gate=Promise.withResolvers()
  server.config.resolve=async (_,query)=>{
    if(!query.has('after')) return {streams:[],source_status:status(0)}
    await gate.promise
    return {streams:[extra(0)],source_status:status(5)}
  }
  try {
    await open(page,server)
    await expect(page.locator('.error')).toContainText('Checking more providers')
    gate.resolve()
    await ready(page)
    await expect(page.locator('.error')).toBeHidden()
    await page.keyboard.press('a')
    await expect(menu(page).locator('button[aria-pressed=true]')).toContainText('VidFast')
  } finally {gate.resolve()}
})

test('a bogus late HD label rolls back to the original without playing the low copy',async({page,server})=>{
  const gate=Promise.withResolvers()
  server.config.resolve=async (_,query)=>{
    if(!query.has('after')) return {streams:[low],source_status:status(0)}
    await gate.promise
    return {streams:[extra(0,{play_url:'/media/video.mp4'})],source_status:status(5)}
  }
  await page.addInitScript(()=>{
    window.playHeights=[]
    document.addEventListener('playing',e=>window.playHeights.push(e.target.videoHeight),true)
  })
  try {
    await open(page,server)
    await ready(page)
    await page.keyboard.press('4')
    const at=await current(page)
    gate.resolve()
    await expect.poll(()=>paths(server).includes('/media/video.mp4')).toBe(true)
    await expect.poll(()=>video(page).evaluate(v=>v.videoHeight)).toBe(720)
    await ready(page)
    expect(await current(page)).toBeGreaterThanOrEqual(at-.3)
    expect(await page.evaluate(()=>window.playHeights)).not.toContain(360)
  } finally {gate.resolve()}
})

test('delayed providers respect a manual language and requests stop on close',async({page,server})=>{
  const gate=Promise.withResolvers(),end=Promise.withResolvers()
  server.config.resolve=async (_,query)=>{
    if(!query.has('after'))return {streams:[low,sources[3]],source_status:status(0)}
    if(query.get('after')==='0'){
      await gate.promise
      return {streams:[extra(0)],source_status:status(1)}
    }
    await end.promise
    return {streams:[extra(3)],source_status:status(2)}
  }
  try {
    await open(page,server)
    await ready(page)
    await page.keyboard.press('a')
    await menu(page).getByRole('button',{name:/French/}).click()
    await ready(page)
    gate.resolve()
    await expect.poll(()=>server.calls.some(c=>c.query.after==='1')).toBe(true)
    await page.keyboard.press('a')
    await expect(menu(page).locator('button[aria-pressed=true]')).toContainText('French')
    await expect(menu(page).getByRole('button',{name:/VidFast/})).toBeVisible()
    expect(paths(server)).not.toContain('/media/fullhd.mp4')
    await page.keyboard.press('Escape')
    await button(page,'back').click()
    await expect(page.locator('#player')).toBeHidden()
    end.resolve()
    await pause(350)
    expect(server.calls.some(c=>c.query.after==='2')).toBe(false)
  } finally {gate.resolve();end.resolve()}
})

test('a provider refusal leaves the original playing in Vesper on phones',async({page,server})=>{
  await page.setViewportSize({width:390,height:844})
  const popups=[]
  page.on('popup',p=>popups.push(p))
  await checkDenied(page,server,server.base+'/vesper/')
  expect(popups).toEqual([])
})

test('the older Render response offers only in-player sources and groups unavailable providers',async({page,server})=>{
  await page.setViewportSize({width:320,height:568})
  server.config.resolve=()=>({streams:[low],source_status:status(5,['VidFast'])})
  await open(page,server)
  await ready(page)
  await page.keyboard.press('a')
  await expect(menu(page).locator('.providers').filter({hasText:'No source found'})).toContainText('VidFast')
  await expect(menu(page)).not.toContainText('Server access denied')
  await expect(page.locator('#player a,iframe,object,embed')).toHaveCount(0)
  await expect(menu(page).getByRole('button',{name:/VidFast/})).toHaveCount(0)
  await expect(menu(page).locator('[aria-pressed=true]')).toContainText('English · Original')
})

test('an unavailable provider gives diagnostics and retry stays inside Vesper',async({page,server})=>{
  let succeeded=false
  server.config.resolve=()=>succeeded ? {streams:[extra(0)],source_status:status(5)} :
    {streams:[{kind:'iframe',play_url:'/watch/1'}],source_status:{...status(5,['VidFast']),issues:{VidFast:'http_403'}}}
  await open(page,server)
  await expect(page.locator('#player .error p')).toContainText('Audio & servers')
  await button(page,'servers').click()
  await expect(menu(page)).toContainText('Server access denied')
  await expect(page.locator('#player a,iframe,object,embed')).toHaveCount(0)
  await page.keyboard.press('Escape')
  succeeded=true
  await button(page,'retry').click()
  await ready(page)
  await page.keyboard.press('a')
  await expect(menu(page).locator('[aria-pressed="true"]')).toContainText('VidFast')
  await expect(menu(page)).not.toContainText('Server access denied')
  await expect(page.locator('#player a,iframe,object,embed')).toHaveCount(0)
  expect(paths(server)).not.toContain('/watch/1')
})

test('an in-player VidFast HLS source keeps Vesper controls, captions and quality selection',async({page,server})=>{
  server.config.resolve=()=>({streams:[{...sources[0],providerName:'VidFast'}],captions:tracks,source_status:status(5)})
  await open(page,server)
  await ready(page)
  await expect.poll(()=>video(page).evaluate(v=>v.videoHeight)).toBe(1080)
  await expect(page.locator('.captions')).not.toBeEmpty()
  await page.keyboard.press('a')
  await expect(menu(page).locator('[aria-pressed=true]')).toContainText('VidFast')
  await expect(menu(page)).toContainText('Dialogue')
  await page.keyboard.press('Escape')
  await page.keyboard.press('q')
  await expect(menu(page)).toContainText('Auto')
  await expect(page.locator('#player a,iframe,object,embed')).toHaveCount(0)
  expect(paths(server)).toContain('/media/master.m3u8')
})
