import { test, expect } from './browser.mjs'
import { service, sources, tracks } from './service.mjs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const app = pathToFileURL(resolve('release/Vesper.html')).href
const portrait = {width:390,height:844}
const landscape = {width:844,height:390}
test.use({hasTouch:true,isMobile:true,viewport:portrait})

const button = (page,key) => page.locator('#player .chrome [data-do="' + key + '"]')
const video = page => page.locator('#player video')
const pageFull = page => page.evaluate(() => !!document.fullscreenElement)
const ready = async page => {
  await expect.poll(() => video(page).evaluate(v => v.readyState)).toBeGreaterThanOrEqual(2)
  await video(page).evaluate(v => v.pause())
  await expect(page.locator('.captions')).not.toBeEmpty()
}
const open = async page => {
  await page.goto(app)
  await page.locator('#enter').tap()
  await page.locator('.feature .primary').tap()
  await ready(page)
}
const noPageFullscreen = () => {
  Object.defineProperty(document,'fullscreenEnabled',{value:false})
  Object.defineProperty(document,'webkitFullscreenEnabled',{value:false})
}

test.beforeEach(async ({page,server}) => {
  server.config.resolve = () => ({streams:[sources[2]],captions:tracks})
  await page.addInitScript(() => {
    window.rotation = []
    Object.defineProperties(screen.orientation,{
      lock:{configurable:true,value:async mode => {
        window.rotation.push(mode)
        if (window.denyRotation) throw new Error('Orientation lock unavailable')
      }},
      unlock:{configurable:true,value:() => { window.rotation.push('unlock') }},
    })
  })
})

for (const [name,size] of [['phone',portrait],['tablet',{width:1180,height:820}]]) {
  test(name+' can bring back faded controls with one tap and pause the video',async({page})=>{
    await page.setViewportSize(size)
    await page.goto(app)
    await page.locator('#enter').tap()
    await page.locator('.feature .primary').tap()
    const player=page.locator('#player')
    const tapPicture=()=>page.touchscreen.tap(size.width*.35,size.height*.36)
    await expect(player).toHaveClass(/quiet/,{timeout:12000})
    await tapPicture()
    await expect(player).not.toHaveClass(/quiet/,{timeout:1500})
    expect(await video(page).evaluate(v=>v.paused)).toBe(false)
    await button(page,'dialogue').tap()
    await expect(page.locator('#options legend')).toHaveText('Dialogue booster')
    await button(page,'dialogue').tap()
    await tapPicture()
    await expect(player).toHaveClass(/quiet/)
    await tapPicture()
    await expect(player).not.toHaveClass(/quiet/,{timeout:1500})
    await button(page,'toggle').tap()
    await expect.poll(()=>video(page).evaluate(v=>v.paused)).toBe(true)
  })
}

test('a phone can open and close a watch party inside fullscreen', async ({page,server}) => {
  await open(page)
  await button(page,'full').tap()
  await expect.poll(() => pageFull(page)).toBe(true)
  await page.setViewportSize(landscape)
  await button(page,'party').tap()
  await page.locator('#party-create').tap()
  await expect(page.locator('#party-members')).toContainText('Host (you)')
  await expect.poll(() => pageFull(page)).toBe(true)
  await page.locator('#party-return').tap()
  await expect(page.locator('#party')).toBeHidden()
  await expect(button(page,'party')).toHaveAttribute('data-count','1')
  await button(page,'party').tap()
  await page.locator('#party-leave').tap()
  await expect.poll(()=>server.parties.stats().rooms).toBe(0)
  await expect.poll(() => pageFull(page)).toBe(true)
  await button(page,'full').tap()
  await expect.poll(() => pageFull(page)).toBe(false)
})

test('phone fullscreen keeps playback and controls, unlocks on exit and on close', async ({page}) => {
  await open(page)
  await video(page).evaluate(v => { v.currentTime = 8 })
  await button(page,'full').tap()
  await expect.poll(() => pageFull(page)).toBe(true)
  expect(await page.evaluate(() => document.fullscreenElement === document.querySelector('#player .player-stage'))).toBe(true)
  await expect.poll(() => page.evaluate(() => window.rotation)).toEqual(['landscape'])
  await page.setViewportSize(landscape)
  await expect(button(page,'full')).toHaveAccessibleName(/Exit full screen/)
  await expect(button(page,'keys')).toBeHidden()
  await expect(button(page,'pip')).toBeHidden()
  await expect(video(page)).toHaveCSS('object-fit','contain')
  await button(page,'fit').tap()
  await expect(video(page)).toHaveCSS('object-fit','cover')
  await button(page,'fit').tap()
  await expect(video(page)).toHaveCSS('object-fit','contain')
  expect(await video(page).evaluate(v => [v.paused,v.currentTime])).toEqual([true,8])
  await button(page,'forward').tap()
  expect(await video(page).evaluate(v => v.currentTime)).toBeCloseTo(18,1)
  await button(page,'fit').tap()
  await button(page,'next').tap()
  await ready(page)
  await expect(page.locator('.mobile-title')).toContainText('Part 1.2')
  expect(await pageFull(page)).toBe(true)
  await expect(video(page)).toHaveCSS('object-fit','cover')
  await page.evaluate(() => document.exitFullscreen())
  await expect(button(page,'full')).toHaveAccessibleName(/^Full screen/)
  await expect(button(page,'fit')).toBeHidden()
  await expect(video(page)).toHaveCSS('object-fit','contain')
  expect(await page.evaluate(() => window.rotation)).toEqual(['landscape','unlock'])
  await button(page,'full').tap()
  await expect.poll(() => pageFull(page)).toBe(true)
  await button(page,'back').tap()
  await expect(page.locator('#player')).toBeHidden()
  await expect.poll(() => pageFull(page)).toBe(false)
  expect(await page.evaluate(() => window.rotation)).toEqual(['landscape','unlock','landscape','unlock'])
})

test('video-only phones retain Vesper controls and the enhanced picture in landscape',async ({page})=>{
  await page.addInitScript(noPageFullscreen)
  await page.addInitScript(()=>{
    HTMLVideoElement.prototype.webkitEnterFullscreen=function(){window.usedNative=true}
  })
  await open(page)
  await button(page,'quality').tap()
  await page.locator('#options [name=enhance][value=natural]').tap()
  await expect(page.locator('.picture canvas')).toBeVisible()
  await button(page,'quality').tap()
  await button(page,'full').tap()
  await expect(page.locator('#player')).not.toHaveClass(/sideways/)
  await page.locator('[data-do="landscape"]').tap()
  await expect(button(page,'full')).toHaveAccessibleName(/Exit landscape view/)
  await expect(page.locator('#player')).toHaveClass(/sideways/)
  expect(await page.evaluate(()=>window.usedNative)).toBeUndefined()
  await expect(button(page,'dialogue')).toBeVisible()
  await button(page,'fit').tap()
  await expect(page.locator('.picture canvas')).toHaveCSS('object-fit','cover')
  await button(page,'forward').tap()
  await expect.poll(()=>video(page).evaluate(v=>v.currentTime)).toBeGreaterThan(9.9)
  await expect(page.locator('.picture canvas')).toBeVisible()
  await button(page,'full').tap()
  await expect(page.locator('.picture canvas')).toHaveCSS('object-fit','contain')
})

test('video-only WebKit fullscreen mirrors timed subtitles once and restores the custom renderer', async ({page}) => {
  await page.addInitScript(noPageFullscreen)
  await page.addInitScript(() => {
    HTMLVideoElement.prototype.webkitEnterFullscreen = function() {
      window.nativeUserGesture = navigator.userActivation.isActive
      this.dispatchEvent(new Event('webkitbeginfullscreen'))
    }
  })
  await open(page)
  await button(page,'captions').tap()
  await page.locator('#options [data-do="later"]').tap()
  await button(page,'captions').tap()
  await video(page).evaluate(v => { v.currentTime = 6 })
  for (let n=0; n<2; n++) {
    await button(page,'full').tap()
    await expect(button(page,'full')).toHaveAccessibleName(/Exit full screen/)
    expect(await page.evaluate(() => window.nativeUserGesture)).toBe(true)
    const state = await video(page).evaluate(v => {
      const t = v.textTracks[0], cue = t.cues[0]
      return [v.textTracks.length,t.mode,t.cues.length,cue.text,cue.startTime,cue.endTime]
    })
    expect(state).toEqual([1,'showing',1,'The first time a caption appeared.',.25,35.25])
    await video(page).evaluate(v => {
      v.textTracks[0].mode = 'disabled'
      v.dispatchEvent(new Event('timeupdate'))
    })
    expect(await video(page).evaluate(v => v.textTracks[0].mode)).toBe('disabled')
    await video(page).dispatchEvent('webkitendfullscreen')
    await expect(button(page,'full')).toHaveAccessibleName(/^Full screen/)
    expect(await video(page).evaluate(v => [v.textTracks[0].mode,v.currentTime])).toEqual(['disabled',6])
    await expect(page.locator('.captions')).toContainText('first time')
  }
  await button(page,'captions').tap()
  await page.locator('#options [data-do="cc-off"]').tap()
  await button(page,'full').tap()
  expect(await video(page).evaluate(v => v.textTracks[0].mode)).toBe('disabled')
})

test('touch targets and captions stay clear at narrow portrait and short landscape sizes', async ({page}) => {
  await open(page)
  await page.locator('#sub-file').setInputFiles({
    name:'dialogue.srt',mimeType:'text/plain',
    buffer:Buffer.from('1\n00:00:00,000 --> 00:00:34,000\nA longer line that wraps as the screen gets narrower.\nKeep both lines above the controls.'),
  })
  await expect(page.locator('.captions')).toContainText('above the controls')
  for (const [width,height] of [[320,568],[390,844],[640,280],[568,320],[844,390],[932,430]]) {
    await page.setViewportSize({width,height})
    await expect.poll(() => page.evaluate(() => {
      const box = sel => document.querySelector(sel).getBoundingClientRect()
      const cap = box('.captions'), bar = box('.timeline'), transport = box('.transport')
      const buttons = [...document.querySelectorAll('.chrome button')].filter(el => el.offsetWidth)
      return buttons.every(el => {
        const r = el.getBoundingClientRect()
        return r.left >= 0 && r.right <= innerWidth + .5 && r.top >= 0 && r.bottom <= innerHeight + .5 &&
          el.contains(document.elementFromPoint(r.left + r.width/2, r.top + r.height/2))
      }) && cap.bottom <= bar.top && transport.bottom <= cap.top && transport.top >= box('.player-top').bottom
    }),{message:width + ' x ' + height}).toBe(true)
  }
})

test('a rejected native text track never blocks the video fullscreen gesture',async ({page}) => {
  await page.addInitScript(noPageFullscreen)
  await page.addInitScript(() => {
    window.trackRequests = 0
    HTMLVideoElement.prototype.addTextTrack = () => {
      window.trackRequests++
      throw new Error('Native text tracks unsupported')
    }
    HTMLVideoElement.prototype.webkitEnterFullscreen = function() {
      window.nativeVideo = true
      this.dispatchEvent(new Event('webkitbeginfullscreen'))
    }
  })
  await open(page)
  await button(page,'full').tap()
  await video(page).dispatchEvent('timeupdate')
  expect(await page.evaluate(() => [window.nativeVideo,window.trackRequests])).toEqual([true,1])
  await video(page).dispatchEvent('webkitendfullscreen')
  await expect(page.locator('.captions')).toContainText('first time')
  await expect(button(page,'full')).toHaveAccessibleName(/^Full screen/)
})

test('restricted webview offers a usable landscape view, including seek and rotation back', async ({page}) => {
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new Error('Fullscreen disallowed'))
  })
  await open(page)
  await button(page,'full').tap()
  const player = page.locator('#player')
  await expect(player).toHaveClass(/sideways/)
  const box = await player.boundingBox()
  expect(box).toEqual({x:0,y:0,...portrait})
  const seek = await page.locator('.timeline input').boundingBox()
  await page.touchscreen.tap(seek.x + seek.width / 2,seek.y + seek.height * .5)
  expect(await video(page).evaluate(v => Math.abs(v.currentTime / v.duration - .5))).toBeLessThan(.03)
  await button(page,'captions').tap()
  const panel = await page.locator('#options').boundingBox()
  const caption = await page.locator('.captions').boundingBox()
  expect(panel.y).toBeGreaterThan(caption.y + caption.height)
  await button(page,'captions').tap()
  await page.setViewportSize(landscape)
  await expect(player).not.toHaveClass(/sideways/)
  expect(await player.boundingBox()).toEqual({x:0,y:0,...landscape})
  await button(page,'full').tap()
  await expect(player).not.toHaveClass(/is-fullscreen/)
  await page.setViewportSize(portrait)
  await expect(player).not.toHaveClass(/sideways/)
})

test('direct cross-origin HLS plays in fullscreen even if the phone rejects orientation lock',async ({page,server}) => {
  const cdn = await service()
  try {
    const direct = {...sources[0],play_url:cdn.base + sources[0].play_url}
    server.config.resolve = () => ({streams:[direct],captions:tracks})
    await page.addInitScript(() => { window.denyRotation = true })
    await open(page)
    await button(page,'full').tap()
    await expect.poll(() => pageFull(page)).toBe(true)
    await button(page,'toggle').tap()
    await expect.poll(() => video(page).evaluate(v => v.currentTime)).toBeGreaterThan(.5)
    await button(page,'full').tap()
    await expect.poll(() => pageFull(page)).toBe(false)
    await expect(button(page,'full')).toHaveAccessibleName(/^Full screen/)
    expect(await page.evaluate(() => window.rotation)).toEqual(['landscape'])
    expect(cdn.calls.some(c => c.path.endsWith('.ts'))).toBe(true)
    expect(server.calls.some(c => c.path.startsWith('/media/') || c.path === '/api/proxy')).toBe(false)
  } finally { await cdn.close() }
})
