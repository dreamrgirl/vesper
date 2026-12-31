import { test, expect } from './browser.mjs'
import { resolve } from 'node:path'
import { button, current, paused, play, ready, video } from './party-helpers.mjs'
import { connect, sources, tracks } from './service.mjs'

const option = (page,value) => page.locator('#options [name="enhance"][value="'+value+'"]')
const surface = page => page.locator('#player .picture canvas.enhanced')
const detail = page => page.locator('.upscale p')

async function local(page,server,filename='video.mp4') {
  await page.goto(server.base+'/vesper/')
  await page.locator('#enter').click()
  await page.locator('#files').setInputFiles(resolve('.dev/media/'+filename))
  await ready(page)
  await button(page,'toggle').click()
  await ready(page,false)
  await page.keyboard.press('q')
}

// Sample the actual composited test chart, including any difference between
// color conversion in the browser's native video plane and its GPU textures.
async function chart(page) {
  const png=await page.screenshot({clip:{x:20,y:165,width:800,height:130}})
  return page.evaluate(async raw=>{
    const bytes=Uint8Array.from(atob(raw),c=>c.charCodeAt(0))
    const image=await createImageBitmap(new Blob([bytes],{type:'image/png'}))
    const canvas=document.createElement('canvas')
    canvas.width=image.width
    canvas.height=image.height
    const ctx=canvas.getContext('2d')
    ctx.drawImage(image,0,0)
    image.close()
    const data=ctx.getImageData(0,0,canvas.width,canvas.height).data
    const colors=[20,270,510,710].flatMap(x=>[...ctx.getImageData(x,112,1,1).data].slice(0,3))
    let edges=0
    for (let i=5;i<data.length;i+=4) if (i%(canvas.width*4)>1) edges+=(data[i]-data[i-4])**2
    return {edges,colors}
  },png.toString('base64'))
}

test('on-device upscale draws sharper frames while preserving colors, playback position and source resolution',async({page,server})=>{
  await page.setViewportSize({width:1280,height:720})
  await local(page,server)
  await video(page).evaluate(v=>{ v.currentTime=.9 })
  await expect.poll(()=>video(page).evaluate(v=>v.seeking)).toBe(false)
  const original=await video(page).evaluate(v=>[v.currentSrc,v.videoWidth,v.videoHeight,v.currentTime])
  await expect(option(page,'off')).toBeChecked()
  await expect(surface(page)).toHaveCount(0)
  const baseline=await chart(page)
  for (const preset of ['natural','sharp']) {
    await option(page,preset).check()
    await expect(surface(page)).toBeVisible()
    await expect(detail(page)).toContainText('1280 × 720')
    await expect(page.locator('.panel-quality .option-status')).toContainText('640 × 360')
    expect(await surface(page).evaluate(c=>[c.width,c.height,getComputedStyle(c).pointerEvents])).toEqual([1280,720,'none'])
    expect(await video(page).evaluate(v=>[v.currentSrc,v.videoWidth,v.videoHeight,v.currentTime])).toEqual(original)
    expect(await paused(page)).toBe(true)
    const boosted=await chart(page)
    expect(boosted.edges).toBeGreaterThan(baseline.edges*1.02)
    expect(Math.max(...boosted.colors.map((x,i)=>Math.abs(x-baseline.colors[i])))).toBeLessThanOrEqual(6)
  }
  await page.keyboard.press('Escape')
  await page.keyboard.press('ArrowRight')
  await expect.poll(()=>current(page)).toBeCloseTo(10.9,1)
  await expect(surface(page)).toBeVisible()
  await page.setViewportSize({width:960,height:600})
  await expect.poll(()=>surface(page).evaluate(c=>[c.width,c.height])).toEqual([960,540])
  await page.keyboard.press('q')
  await option(page,'off').check()
  await expect(surface(page)).toHaveCount(0)
  await expect(video(page)).toBeVisible()
})

test('the saved setting follows a touch user through playback and retains a widescreen crop',async({browser,server})=>{
  const page=await browser.newPage({viewport:{width:1024,height:768},isMobile:true,hasTouch:true,deviceScaleFactor:2,reducedMotion:'reduce'})
  try {
    await connect(page,server)
    await local(page,server,'cinema.mp4')
    await option(page,'natural').tap()
    await expect(surface(page)).toBeVisible()
    expect(await surface(page).evaluate(c=>[c.width,c.height,getComputedStyle(c).objectFit])).toEqual([2048,853,'contain'])
    await expect(page.locator('.option-status')).toContainText('1920 × 800')
    await button(page,'quality').tap()
    await button(page,'back').tap()
    await expect(surface(page)).toHaveCount(0)
    await page.locator('#files').setInputFiles(resolve('.dev/media/video.mp4'))
    await ready(page)
    await expect(surface(page)).toBeVisible()
    await expect.poll(()=>current(page)).toBeGreaterThan(.35)
    await button(page,'toggle').tap()
    await button(page,'quality').tap()
    await expect(option(page,'natural')).toBeChecked()
    await expect(detail(page)).toContainText('1280 × 720')
  } finally { await page.close() }
})

test('web video stays playable when WebGL is absent and a failed effect cannot change the stream',async({page,server})=>{
  await page.addInitScript(()=>{
    const get=HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext=function(kind,...rest){
      return kind==='webgl2' ? null : get.call(this,kind,...rest)
    }
  })
  await page.goto(server.base+'/vesper/')
  await page.locator('#enter').click()
  await play(page)
  await ready(page)
  const before=await current(page)
  const src=await video(page).evaluate(v=>v.currentSrc)
  await page.keyboard.press('q')
  await option(page,'sharp').check()
  await expect(detail(page)).toContainText('Unavailable')
  await expect(surface(page)).toHaveCount(0)
  await expect.poll(()=>current(page)).toBeGreaterThan(before+.3)
  expect(await video(page).evaluate(v=>v.currentSrc)).toBe(src)
  await expect(button(page,'quality-best')).toHaveAttribute('aria-pressed','true')
})

test('recover from a lost GPU and fall back when frames drop without seeking or replacing the decoder',async({page,server})=>{
  await page.addInitScript(()=>{
    const native=HTMLVideoElement.prototype.getVideoPlaybackQuality
    HTMLVideoElement.prototype.getVideoPlaybackQuality=function(){
      if (!window.simulateDrops) return native.call(this)
      const total=Math.floor(this.currentTime*30)
      return {totalVideoFrames:total,droppedVideoFrames:Math.floor(total/3)}
    }
  })
  await local(page,server)
  await option(page,'natural').check()
  await expect(surface(page)).toBeVisible()
  await surface(page).evaluate(c=>c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext())
  await expect(surface(page)).toHaveCount(0)
  await expect(detail(page)).toContainText('original')
  await page.evaluate(()=>{window.simulateDrops=true})
  await option(page,'sharp').check()
  await expect(surface(page)).toBeVisible()
  await page.keyboard.press('k')
  await expect(detail(page)).toContainText('smooth',{timeout:9000})
  await expect(surface(page)).toHaveCount(0)
  await ready(page)
  const now=await current(page)
  await expect.poll(()=>current(page)).toBeGreaterThan(now+.2)
})

test('HLS enhancement keeps captions above the picture and leaves both audio and quality independent',async({page,server})=>{
  server.config.resolve=()=>({streams:[{...sources[0],play_url:'/media/sd.m3u8',width:640,height:360}],captions:tracks})
  await page.goto(server.base+'/vesper/')
  await page.locator('#enter').click()
  await play(page)
  await ready(page)
  await button(page,'toggle').click()
  await page.keyboard.press('q')
  await option(page,'sharp').check()
  await expect(surface(page)).toBeVisible()
  await expect(page.locator('#player video')).toHaveCount(1)
  await expect(button(page,'quality-best')).toHaveAttribute('aria-pressed','true')
  await page.keyboard.press('Escape')
  await page.keyboard.press('b')
  await expect(button(page,'dialogue')).toHaveAccessibleName(/Medium/)
  await expect(surface(page)).toBeVisible()
  await expect(page.locator('.captions')).toContainText('first time')
  expect(await page.locator('.caption-layer').evaluate(el=>+getComputedStyle(el).zIndex)).toBeGreaterThan(0)
})
