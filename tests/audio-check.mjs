import { expect } from '@playwright/test'
import { sources } from './service.mjs'
import { button, current, paused, play, ready, video } from './party-helpers.mjs'

// Run the exact same checks on the exported web player and installed WebView2.
// English is first and marked DEFAULT; Korean is second in each manifest.
export async function checkAudio(page,server,kind,url) {
  const before = server.calls.length
  server.config.original = 'ko'
  const source = {...sources[kind === 'hls' ? 0 : 1],language:'Korean',language_code:'kor',
    original:null,play_url:kind === 'hls' ? '/media/languages.m3u8' : '/media/languages.mpd'}
  server.config.resolve = () => ({streams:[source],original:'Korean',captions:[]})
  const isOriginal = kind === 'hls' ? /\/kor_\d+\.ts$/ : /\/lang2-\d+\.m4s$/
  const isDub = kind === 'hls' ? /\/eng_\d+\.ts$/ : /\/lang1-\d+\.m4s$/
  const requests = re => server.calls.slice(before).filter(c => re.test(c.path)).map(c => c.path)
  await page.goto(url)
  await page.locator('#enter').click()
  await play(page)
  await ready(page)
  await expect.poll(()=>current(page)).toBeGreaterThan(.18)
  expect(requests(isOriginal).length).toBeGreaterThan(0)
  expect(requests(isDub)).toEqual([])
  await page.keyboard.press('k')
  await page.keyboard.press('3')
  await expect.poll(()=>current(page)).toBeGreaterThan(9)
  const at = await current(page)
  await page.keyboard.press('a')
  const options = page.locator('#options')
  await expect(options.locator('button')).toHaveCount(2)
  await expect(options.locator('button[aria-pressed=true]')).toContainText('Korean · Original')
  await options.getByRole('button',{name:/English · Dub/}).click()
  await expect.poll(()=>requests(isDub).length,{timeout:13000}).toBeGreaterThan(0)
  await ready(page,false)
  await expect.poll(async()=>Math.abs(await current(page)-at)).toBeLessThan(.55)
  expect(await paused(page)).toBe(true)
  expect(await video(page).evaluate(v=>v.videoHeight)).toBe(1080)
  await page.keyboard.press('a')
  await expect(options.locator('button[aria-pressed=true]')).toContainText('English · Dub')
  await page.keyboard.press('Escape')
  await button(page,'back').click()
  await expect(page.locator('#player')).toBeHidden()
}
