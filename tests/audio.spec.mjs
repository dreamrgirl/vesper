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
