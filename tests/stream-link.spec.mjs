import { test as base, expect } from './browser.mjs'
import { service, sources, tracks } from './service.mjs'
import { video, button, play, ready, current, create, back } from './party-helpers.mjs'

const test = base.extend({
  cdn: async ({},use) => {
    const cdn = await service()
    try { await use(cdn) } finally { await cdn.close() }
  },
})
const calls = (service,path) => service.calls.filter(c => c.path === path)
const enter = async (page,server) => {
  await page.goto(server.base + '/vesper/')
  await page.locator('#enter').click()
  await expect(page.locator('#open-stream')).toBeVisible()
}
async function submit(page,url) {
  await page.locator('#stream-url').fill(url)
  await page.locator('#stream-dialog button[type="submit"]').click()
}
async function open(page,url) {
  await page.locator('#open-stream').click()
  await submit(page,url)
}
function privatePlayback(server) {
  expect(server.calls.filter(c => /^\/api\/(search|title|captions|resolve|sub|proxy)/.test(c.path) ||
    c.path.startsWith('/media/') || c.raw.includes('private-token'))).toEqual([])
}
test.beforeEach(async ({page}) => {
  page.on('pageerror',e => { throw e })
})

for (const [index,label] of [[0,'HLS'],[1,'DASH'],[2,'MP4']]) {
  test('direct ' + label + ' uses Vesper without sending the link to the API or saving playback',async ({page,server,cdn}) => {
    await enter(page,server)
    const path = sources[index].play_url.split('?')[0] + '?token=private-token%2Bkey%3D'
    await open(page,cdn.base + path)
    await ready(page)
    await expect.poll(() => current(page)).toBeGreaterThan(.2)
    await expect(page.locator('#stream-url')).toHaveValue('')
    await expect(page.locator('#player [data-do="party"], iframe')).toHaveCount(0)
    await expect(page).toHaveTitle(new RegExp('^' + label))
    expect(cdn.calls.some(c => c.raw === path)).toBe(true)
    await page.keyboard.press('Space')
    await page.keyboard.press('3')
    await expect.poll(() => current(page)).toBeGreaterThan(5)
    await page.keyboard.press('q')
    await expect(page.locator('#options')).toContainText(index === 2 ? 'one resolution' : 'Auto')
    if (index !== 2) await expect(button(page,'quality-auto')).toHaveAttribute('aria-pressed','true')
    await page.keyboard.press('Escape')
    await button(page,'back').click()
    await expect(page.locator('#player')).toBeHidden()
    const saved = await page.evaluate(() => JSON.stringify([location.href,history.state,localStorage,sessionStorage,document.title]))
    expect(saved).not.toContain('private-token')
    expect(saved).not.toContain('"stream"')
    privatePlayback(server)
  })
}

test('a link pasted in Search needs confirmation and cancel clears it without a request',async ({page,server,cdn}) => {
  await enter(page,server)
  await page.locator('#find').click()
  const url = cdn.base + '/media/fullhd.mp4?sig=private-token'
  await page.locator('#query').evaluate((el,url) => {
    const data = new DataTransfer()
    data.setData('text/plain',url)
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
  },url)
  await expect(page.locator('#stream-url')).toHaveValue(url)
  await expect(page.locator('#stream-url')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('#stream-url')).toHaveValue('')
  await expect(page.locator('#stream-dialog')).toBeHidden()
  await page.locator('#open-stream').click()
  await submit(page,cdn.base + '/embed/1?file=trick.mp4')
  await expect(page.locator('#stream-error')).toBeVisible()
  await expect(page.locator('#stream-url')).toHaveAttribute('aria-invalid','true')
  await page.locator('#stream-close').click()
  await expect(page.locator('#open-stream')).toBeFocused()
  await page.locator('#find').click()
  await page.locator('#query').fill(url)
  await expect(page.locator('#stream-url')).toHaveValue(url)
  await expect(page.locator('#query')).toHaveValue('')
  await page.keyboard.press('Escape')
  expect(cdn.calls).toHaveLength(0)
  privatePlayback(server)
})

test('a broken private link can be replaced by keyboard even if the catalogue is offline',async ({page,server,cdn}) => {
  server.config.home = () => null
  await enter(page,server)
  await open(page,cdn.base + '/media/missing.mp4?secret=private-token')
  await expect(page.locator('.error')).toContainText('fresh direct link')
  await button(page,'open-stream').click()
  await expect(page.locator('#stream-url')).toHaveValue('')
  await page.keyboard.type(cdn.base + '/media/cinema.mp4?token=private-token')
  await page.keyboard.press('Enter')
  await ready(page)
  await expect(page.locator('.error')).toBeHidden()
  await expect.poll(() => video(page).evaluate(v => v.videoHeight)).toBe(800)
  await button(page,'back').click()
  await expect(page.locator('#player')).toBeHidden()
  privatePlayback(server)
})

test('a private HLS link exposes real audio choices and retains the playhead on a language change',async ({page,server,cdn}) => {
  await enter(page,server)
  await open(page,cdn.base + '/media/languages.m3u8')
  await ready(page)
  await page.keyboard.press('Space')
  await page.keyboard.press('3')
  const at = await current(page)
  await page.keyboard.press('a')
  const selected = page.locator('#options [aria-pressed="true"]')
  await expect(selected).toContainText('English')
  await page.locator('#options button').filter({hasText:'Korean'}).click()
  await expect.poll(() => calls(cdn,'/media/korean.m3u8').length).toBeGreaterThan(0)
  await ready(page,false)
  await expect.poll(async () => Math.abs(await current(page) - at)).toBeLessThan(.6)
  await expect(button(page,'audio')).toHaveAccessibleName(/Korean/)
  privatePlayback(server)
})

test('the host cannot play a private stream into an active watch party',async ({page,server}) => {
  await enter(page,server)
  await create(page)
  await back(page)
  await page.locator('#open-stream').click()
  await expect(page.locator('#stream-dialog')).toBeHidden()
  await expect(page.locator('#toast')).toContainText('Leave the watch party')
  privatePlayback(server)
})

test('a direct catalogue route keeps the same track and paused playhead on one automatic fallback',async ({page,server,cdn}) => {
  const source = {...sources[2],direct_play_url:cdn.base + '/media/fullhd.mp4'}
  server.config.resolve = () => ({streams:[source,sources[3]],captions:tracks})
  await enter(page,server)
  await play(page)
  await ready(page)
  expect(calls(cdn,'/media/fullhd.mp4').length).toBeGreaterThan(0)
  expect(calls(server,'/media/fullhd.mp4')).toHaveLength(0)
  await page.keyboard.press('a')
  await expect(button(page,'source-0')).toContainText('Direct')
  await page.keyboard.press('Escape')
  await page.keyboard.press('k')
  await ready(page,false)
  await page.keyboard.press('3')
  const at = await current(page)
  expect(at).toBeGreaterThan(5)
  await video(page).evaluate(v => {
    Object.defineProperty(v,'error',{value:{code:2},configurable:true})
    v.dispatchEvent(new Event('error'))
    delete v.error
  })
  await expect.poll(() => calls(server,'/media/fullhd.mp4').length).toBeGreaterThan(0)
  await ready(page,false)
  await expect.poll(async () => Math.abs(await current(page) - at)).toBeLessThan(.6)
  await expect(page.locator('.captions')).toContainText('first time')
  await page.keyboard.press('a')
  await expect(button(page,'source-0')).toContainText('Standard route')
  expect(calls(server,'/media/cinema.mp4')).toHaveLength(0)
  expect(calls(server,'/api/resolve')).toHaveLength(1)
})

test('an alternate manifest advertising the wrong audio cannot change the original track',async ({page,server,cdn}) => {
  const source = {...sources[0],play_url:'/media/languages.m3u8',direct_play_url:cdn.base + '/media/languages.m3u8'}
  server.config.resolve = () => ({streams:[source],captions:tracks})
  await page.route(cdn.base + '/media/languages.m3u8',route => route.fulfill({
    contentType:'application/vnd.apple.mpegurl',headers:{'access-control-allow-origin':'*'},
    body:'#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="sound",LANGUAGE="ko",NAME="Korean",DEFAULT=YES,URI="korean.m3u8"\n' +
      '#EXT-X-STREAM-INF:BANDWIDTH=550000,RESOLUTION=1920x1080,AUDIO="sound"\nsilent.m3u8\n',
  }))
  await enter(page,server)
  await play(page)
  await ready(page)
  expect(calls(server,'/media/english.m3u8').length).toBeGreaterThan(0)
  expect(calls(server,'/media/korean.m3u8')).toHaveLength(0)
  expect(calls(cdn,'/media/korean.m3u8')).toHaveLength(0)
  await expect(button(page,'audio')).toHaveAccessibleName(/English · Original/)
})

test('when a direct catalogue host denies CORS the same original plays on the regular route',async ({page,server,cdn}) => {
  cdn.config.noCorsMedia = true
  const source = {...sources[2],direct_play_url:cdn.base + '/media/fullhd.mp4'}
  server.config.resolve = () => ({streams:[sources[3],source],captions:tracks})
  await enter(page,server)
  await play(page)
  await ready(page)
  expect(calls(cdn,'/media/fullhd.mp4')).toHaveLength(1)
  expect(calls(server,'/media/fullhd.mp4').length).toBeGreaterThan(0)
  expect(calls(server,'/media/cinema.mp4')).toHaveLength(0)
  await expect(button(page,'audio')).toHaveAccessibleName(/English · Original/)
})

test('a browser without Media Source Extensions can recover from DASH and play an MP4',async ({page,server,cdn}) => {
  await page.addInitScript(() => {
    for (const name of ['MediaSource','ManagedMediaSource','WebKitMediaSource']) delete window[name]
  })
  await enter(page,server)
  await open(page,cdn.base + sources[1].play_url)
  await expect(page.locator('.error')).toContainText('can’t play DASH')
  await expect(page.locator('.error [data-do="retry"]')).toBeHidden()
  expect(cdn.calls).toHaveLength(0)
  await button(page,'open-stream').click()
  await submit(page,cdn.base + sources[2].play_url)
  await ready(page)
  await button(page,'back').click()
  await expect(page.locator('#player')).toBeHidden()
  privatePlayback(server)
})

test.describe('phone stream form', () => {
  test.use({isMobile:true,hasTouch:true,viewport:{width:320,height:568}})
  test('fits narrow phones, opens a signed link and keeps Vesper controls in fullscreen',async ({page,server,cdn}) => {
    await enter(page,server)
    const buttonBox = await page.locator('#open-stream').boundingBox()
    expect(buttonBox.width).toBeGreaterThanOrEqual(44)
    expect(buttonBox.height).toBeGreaterThanOrEqual(44)
    await page.locator('#open-stream').tap()
    await expect(page.locator('#stream-url')).toBeFocused()
    for (const [width,height] of [[320,568],[667,320],[390,844]]) {
      await page.setViewportSize({width,height})
      const box = await page.locator('#stream-dialog').boundingBox()
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(width)
      expect(box.y + box.height).toBeLessThanOrEqual(height)
      expect(await page.locator('#stream-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
    }
    await page.locator('#stream-url').fill(cdn.base + sources[0].play_url)
    await page.locator('#stream-dialog button[type="submit"]').tap()
    await ready(page)
    await button(page,'full').tap()
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true)
    await expect(button(page,'quality')).toBeVisible()
    await button(page,'full').tap()
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false)
    expect(cdn.calls.some(c => c.path.endsWith('.ts'))).toBe(true)
    privatePlayback(server)
  })
})
