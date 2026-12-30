import { test, expect } from './browser.mjs'
import { checkAudio } from './audio-check.mjs'
import { sources } from './service.mjs'
import { button, play, ready, video } from './party-helpers.mjs'

const original = {...sources[2], language:'Korean',language_code:'kor',original:null,
  width:1280,height:720,play_url:'/media/original720.mp4'}
const dub = {...sources[0],language:'English',language_code:'en',original:false}
const unknown = {...sources[3],language:null,language_code:null,original:null}
const media = server => server.calls.filter(c=>c.path.startsWith('/media/')).map(c=>c.path)
async function start(page,server,streams) {
  server.config.original='ko'
  if (streams) server.config.resolve=()=>({streams})
  await page.goto(server.base+'/vesper/')
  await page.locator('#enter').click()
  await play(page)
}
for (const kind of ['hls','dash']) {
  test(kind+' loads the original audio segment first and preserves time when switching the embedded track',
    async({page,server})=>checkAudio(page,server,kind,server.base+'/vesper/'))
}

test('a 720p Korean original beats a 1080p dub and an unverified widescreen file',async({page,server})=>{
  await page.setViewportSize({width:390,height:844})
  await start(page,server,[dub,unknown,original])
  await ready(page)
  expect(await video(page).evaluate(v=>v.videoHeight)).toBe(720)
  expect(new Set(media(server))).toEqual(new Set(['/media/original720.mp4']))
  await page.keyboard.press('a')
  const list=page.locator('#options')
  await expect(list.locator('button').first()).toContainText('Korean · Original')
  await expect(list.locator('[aria-pressed=true]')).toContainText('Korean · Original')
  await expect(list).toContainText('English · Dub')
  await expect(list).toContainText('Unknown language')
  await page.keyboard.press('Escape')
  await page.keyboard.press('q')
  await expect(button(page,'quality-best')).toHaveAttribute('aria-pressed','true')
  await expect(button(page,'quality-1080')).toHaveCount(0)
  await button(page,'quality-hd').click()
  await expect(page.locator('.error')).toContainText('1080p unavailable')
  expect(media(server)).not.toContain('/media/master.m3u8')
  await button(page,'allow-lower').click()
  await ready(page)
  expect(await video(page).evaluate(v=>v.videoHeight)).toBe(720)
})

test('an early dub waits for the highest resolution original from a later provider',async({page,server})=>{
  const full={...original,key:'full',width:1920,height:1080,providerName:'Second',play_url:'/media/fullhd.mp4'}
  server.config.resolve=n=>n===1?{streams:[dub],partial:true,wait_for_providers:true}:{streams:[dub,original,full]}
  await start(page,server)
  await ready(page)
  expect(new Set(media(server))).toEqual(new Set(['/media/fullhd.mp4']))
  await page.keyboard.press('a')
  await expect(page.locator('#options button[aria-pressed=true]')).toContainText('Second')
})

test('only dubs and unknown tracks ask for a choice without loading any video',async({page,server})=>{
  await start(page,server,[unknown,dub])
  await expect(page.locator('.error')).toContainText('original Korean audio')
  expect(media(server)).toEqual([])
  await button(page,'servers').click()
  await expect(page.locator('#options [aria-pressed=true]')).toHaveCount(0)
  await page.locator('#options').getByRole('button',{name:/English · Dub/}).click()
  await ready(page)
  expect(media(server)).toContain('/media/master.m3u8')
})

test('an original server failure never silently changes to a dub',async({page,server})=>{
  await start(page,server,[{...original,play_url:'/media/missing.mp4'},dub])
  await expect(page.locator('.error')).toBeVisible()
  expect(media(server)).toContain('/media/missing.mp4')
  expect(media(server)).not.toContain('/media/master.m3u8')
  await button(page,'servers').click()
  await page.locator('#options').getByRole('button',{name:/English · Dub/}).click()
  await ready(page)
})

test('slow title metadata classifies languages before a dub can start',async({page,server})=>{
  server.config.metadataDelay=1050
  await start(page,server,[dub,original])
  await ready(page)
  expect(new Set(media(server))).toEqual(new Set(['/media/original720.mp4']))
})

for(const kind of ['hls','dash']) {
  test(kind+' reads unlabelled provider metadata before playing and exposes its other language',async({page,server})=>{
    const file=kind==='hls'?'/media/languages.m3u8':'/media/languages.mpd'
    const source={...unknown,kind,play_url:file,width:undefined,height:undefined}
    await start(page,server,[dub,source])
    await ready(page)
    const paths=media(server)
    expect(paths).not.toContain('/media/master.m3u8')
    expect(paths.some(p=>/\/(kor_|lang2-)/.test(p))).toBe(true)
    expect(paths.some(p=>/\/(eng_|lang1-)/.test(p))).toBe(false)
    await page.keyboard.press('a')
    await expect(page.locator('#options [aria-pressed=true]')).toContainText('Korean · Original')
    await expect(page.locator('#options button')).toHaveCount(3)
  })
}

test('a provider claiming an absent original cannot play its default dub',async({page,server})=>{
  server.config.original='ta'
  server.config.resolve=()=>({streams:[{...sources[0],language:'Tamil',language_code:'ta',play_url:'/media/languages.m3u8'}]})
  await page.addInitScript(()=>{
    window.playCount=0
    document.addEventListener('playing',()=>window.playCount++,true)
  })
  await page.goto(server.base+'/vesper/')
  await page.locator('#enter').click()
  await play(page)
  await expect(page.locator('.error')).toContainText('original Tamil audio')
  expect(await page.evaluate(()=>window.playCount)).toBe(0)
  await button(page,'servers').click()
  await expect(page.locator('#options')).toContainText('Korean · Dub')
  await expect(page.locator('#options')).toContainText('English · Dub')
  await expect(page.locator('#options')).not.toContainText('Tamil · Original')
  await expect(page.locator('#options [aria-pressed=true]')).toHaveCount(0)
})

test('native audio track selection respects the original and changes only on request',async({page,server})=>{
  await page.addInitScript(()=>{
    const list=[{language:'eng',label:'English',enabled:true},{language:'ko-KR',label:'Korean',enabled:false}]
    Object.defineProperty(HTMLMediaElement.prototype,'audioTracks',{configurable:true,get(){return list}})
  })
  await start(page,server,[original])
  await ready(page)
  const active=()=>video(page).evaluate(v=>Array.from(v.audioTracks,t=>t.enabled))
  expect(await active()).toEqual([false,true])
  await page.keyboard.press('a')
  await page.locator('#options').getByRole('button',{name:/English · Dub/}).click()
  await ready(page)
  expect(await active()).toEqual([true,false])
})

test('a larger late original replaces an early picture while preserving the playhead',async({page,server})=>{
  const first={...original,key:'early',width:1920,height:800,play_url:'/media/cinema.mp4'}
  const larger={...original,key:'late',width:1920,height:1080,play_url:'/media/fullhd.mp4'}
  let finish
  const arrived=new Promise(resolve=>{finish=resolve})
  server.config.resolve=async n=>{
    if(n===1) return {streams:[first],partial:true,wait_for_providers:true}
    await arrived
    return {streams:[first,larger]}
  }
  try {
    await start(page,server)
    await ready(page)
    expect(await video(page).evaluate(v=>v.videoHeight)).toBe(800)
    await page.keyboard.press('k')
    await page.keyboard.press('4')
    const position=await video(page).evaluate(v=>v.currentTime)
    finish()
    await expect.poll(()=>video(page).evaluate(v=>v.videoHeight)).toBe(1080)
    await ready(page,false)
    expect(Math.abs(await video(page).evaluate(v=>v.currentTime)-position)).toBeLessThan(.5)
  } finally {finish()}
})
