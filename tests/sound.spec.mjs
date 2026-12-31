import { test, expect } from './browser.mjs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { button, current, play, ready, video } from './party-helpers.mjs'
import { connect, service, sources } from './service.mjs'
import { checkBoost, level, mode, observeMix, saved } from './sound-check.mjs'

const portable = pathToFileURL(resolve('release/Vesper.html')).href
const go = async (page,site) => {
  await page.goto(site)
  await page.locator('#enter').click()
  await play(page)
  await ready(page)
}

test('the exported player boosts HLS, DASH and MP4, preserves mute and releases audio on close',async({page})=>{
  await checkBoost(page,portable)
})

test('local videos allow one-key dialogue boost, audio presets and a clean bypass without a media reload',async({page})=>{
  await page.addInitScript(observeMix)
  await page.goto(portable)
  await page.locator('#enter').click()
  await page.locator('#files').setInputFiles(resolve('.dev/media/video.webm'))
  await ready(page)
  const src=await video(page).evaluate(v=>v.currentSrc)
  await page.keyboard.press('b')
  await expect.poll(()=>saved(page)).toEqual({dialogue:'medium',volume:'off'})
  await expect.poll(()=>level(page)).toBeGreaterThan(.00001)
  await page.keyboard.press('a')
  await expect(mode(page,'dialogue')).toBeChecked()
  await expect(page.locator('#options .choice')).toHaveCount(0)
  const at=await current(page)
  await page.keyboard.press('ArrowRight')
  await expect.poll(()=>saved(page)).toEqual({dialogue:'high',volume:'off'})
  await page.keyboard.press('ArrowLeft')
  await expect.poll(()=>saved(page)).toEqual({dialogue:'medium',volume:'off'})
  await page.keyboard.press('b')
  await expect(mode(page,'dialogue','off')).toBeChecked()
  await expect.poll(()=>level(page)).toBeGreaterThan(.00001)
  expect(await video(page).evaluate(v=>v.currentSrc)).toBe(src)
  expect(await current(page)-at).toBeLessThan(4)
})

test('old presets migrate and suspended audio resumes on the next touch',async({page,server})=>{
  await page.addInitScript(observeMix)
  await page.addInitScript(()=>localStorage.setItem('vesper.boost','"dialogue"'))
  await go(page,server.base+'/vesper/')
  await expect(button(page,'dialogue')).toHaveAccessibleName(/Medium/)
  await expect.poll(()=>level(page)).toBeGreaterThan(.00001)
  await page.evaluate(()=>window.testGraphs[0].ctx.suspend())
  await expect(button(page,'dialogue')).toHaveAccessibleName(/Suspended/)
  await button(page,'volume').click()
  await expect(button(page,'dialogue')).toHaveAccessibleName(/Medium/)
  await mode(page,'volume','high').check()
  await expect.poll(()=>saved(page)).toEqual({dialogue:'medium',volume:'high'})
  await expect.poll(()=>level(page)).toBeGreaterThan(.00001)
})

test('a host denying CORS still gets native playback after switching from a boosted source',async({page,server})=>{
  await page.addInitScript(observeMix)
  const direct=await service()
  direct.config.noCorsMedia=true
  server.config.resolve=()=>({streams:[sources[0],{...sources[2],play_url:direct.base+'/media/fullhd.mp4'}]})
  try {
    await go(page,server.base+'/vesper/')
    await page.keyboard.press('b')
    await expect.poll(()=>level(page)).toBeGreaterThan(.00001)
    await page.keyboard.press('5')
    await expect.poll(()=>current(page)).toBeGreaterThan(17)
    await page.keyboard.press('a')
    await button(page,'source-1').click()
    await expect.poll(()=>video(page).evaluate(v=>v.currentSrc)).toContain('/media/fullhd.mp4')
    await ready(page)
    await expect.poll(()=>current(page)).toBeGreaterThan(17)
    expect(await video(page).evaluate(v=>v.crossOrigin)).toBe(null)
    expect(await page.evaluate(()=>window.testGraphs.map(g=>g.ctx.state))).toEqual(['closed'])
    await page.keyboard.press('a')
    await expect(mode(page,'dialogue')).toBeDisabled()
    await expect(page.locator('.sound-boost p')).toContainText('unavailable')
    await button(page,'source-0').click()
    await ready(page)
    await expect.poll(()=>level(page)).toBeGreaterThan(.00001)
    expect(await page.evaluate(()=>window.testGraphs.map(g=>g.ctx.state))).toEqual(['closed','running'])
    await page.keyboard.press('m')
    await expect.poll(()=>level(page)).toBe(0)
  } finally {await direct.close()}
})

test('a blocked audio context leaves the player on standard audio and never captures the element',async({page,server})=>{
  await page.addInitScript(()=>{
    window.AudioContext=class extends AudioContext {
      get state(){return 'suspended'}
      resume(){return Promise.reject(Error('Playback requires a new gesture'))}
      createMediaElementSource(){window.captured=true;throw Error('should never capture')}
    }
  })
  await go(page,server.base+'/vesper/')
  const at=await current(page)
  await page.keyboard.press('b')
  await expect(page.locator('.notice')).toContainText('unavailable')
  await expect.poll(()=>current(page)).toBeGreaterThan(at+.1)
  expect(await page.evaluate(()=>window.captured)).toBeUndefined()
  expect(await saved(page)).toBe(null)
  await page.keyboard.press('a')
  await expect(mode(page,'dialogue','off')).toBeChecked()
})

test('the same boost controls fit phone portrait, landscape and small local files',async({browser,server})=>{
  const page=await browser.newPage({hasTouch:true,isMobile:true,viewport:{width:320,height:568},reducedMotion:'reduce'})
  try {
    await connect(page,server)
    await go(page,server.base+'/vesper/')
    await button(page,'toggle').tap()
    const checkBounds = async () => {
      const bounds = await page.locator('.chrome .control:visible, .boost-modes label').evaluateAll(nodes=>
        nodes.every(n=>{
          const r=n.getBoundingClientRect()
          return r.left>=0 && r.right<=innerWidth+.1 && r.top>=0 && r.bottom<=innerHeight+.1
        }))
      expect(bounds).toBe(true)
    }
    for (const [width,height] of [[320,568],[844,390],[820,1180],[1180,820]]) {
      await page.setViewportSize({width,height})
      await button(page,'dialogue').tap()
      await mode(page,'dialogue','high').tap()
      await expect(mode(page,'dialogue','high')).toBeChecked()
      await expect(button(page,'dialogue')).toHaveAccessibleName(/Dialogue booster · High/)
      await checkBounds()
      if (process.env.VESPER_SCREENSHOTS) await page.screenshot({path:'.dev/sound-'+width+'.png'})
      await button(page,'volume').tap()
      await mode(page,'volume').tap()
      await expect.poll(()=>saved(page)).toEqual({dialogue:'high',volume:'medium'})
      await checkBounds()
      await button(page,'volume').tap()
      await button(page,'quality').tap()
      await expect(button(page,'quality-auto')).toContainText('Adjusts to your connection')
      if (process.env.VESPER_SCREENSHOTS) await page.screenshot({path:'.dev/sound-quality-'+width+'.png'})
      await button(page,'quality').tap()
    }
    await button(page,'back').tap()
    await page.setViewportSize({width:320,height:568})
    await page.locator('#files').setInputFiles(resolve('.dev/media/video.webm'))
    await ready(page)
    await button(page,'audio').tap()
    await expect(mode(page,'dialogue','high')).toBeChecked()
    await expect(mode(page,'volume')).toBeChecked()
    await checkBounds()
    await mode(page,'dialogue','off').tap()
    await expect.poll(()=>saved(page)).toEqual({dialogue:'off',volume:'medium'})
  } finally { await page.close() }
})

test('speech tuning lifts quiet detail, limits loud transients and bypasses at unity',async({page})=>{
  // Offline rendering uses the shipping graph, including the browser's
  // native filters, compressor and soft ceiling. No sound reaches speakers.
  const script=stripTypeScriptTypes(readFileSync('src/sound.ts','utf8')).replaceAll('export ','')
  await page.addScriptTag({content:script+'\nwindow.testGraph=boostGraph'})
  const measured=await page.evaluate(async()=>{
    const result={}
    const levels = ['off','medium','high']
    for (const dialogue of levels) for (const volume of levels) {
      const rate=48000
      const ctx=new OfflineAudioContext(2,rate*3,rate)
      const buffer=ctx.createBuffer(2,ctx.length,rate)
      const input=buffer.getChannelData(0)
      for (let i=0;i<input.length;i++) {
        const t=i/rate
        input[i]=t<1 ? .01*Math.sin(2*Math.PI*85*t) : t<2 ? .01*Math.sin(2*Math.PI*2400*t) : .98*Math.sin(2*Math.PI*700*t)
      }
      buffer.getChannelData(1).set(input)
      const source=ctx.createBufferSource()
      source.buffer=buffer
      const graph=window.testGraph(ctx)
      source.connect(graph.input)
      graph.set({dialogue,volume})
      source.start()
      const audio=await ctx.startRendering()
      const output=audio.getChannelData(0)
      const rms=arr=>Math.sqrt(arr.reduce((sum,x)=>sum+x*x,0)/arr.length)
      const gain=t=>{
        const at=arr=>rms(arr.subarray(rate*(t+.4),rate*(t+.9)))
        return 20*Math.log10(at(output)/at(input))
      }
      result[dialogue+'_'+volume]={bass:gain(0),voice:gain(1),loud:gain(2),peak:output.reduce((p,x)=>Math.max(p,Math.abs(x)),0)}
    }
    return result
  })
  expect(measured.off_off.voice).toBeCloseTo(0,3)
  expect(measured.off_off.loud).toBeCloseTo(0,3)
  expect(measured.medium_off.voice-measured.medium_off.bass).toBeGreaterThan(6)
  expect(measured.high_off.voice-measured.high_off.bass).toBeGreaterThan(10)
  expect(measured.high_off.voice-measured.medium_off.voice).toBeGreaterThan(3)
  expect(measured.off_high.voice-measured.off_medium.voice).toBeGreaterThan(3)
  expect(measured.off_high.bass).toBeCloseTo(measured.off_high.voice,1)
  for (const [key,boosted] of Object.entries(measured)) {
    if (key==='off_off') continue
    expect(boosted.voice).toBeGreaterThan(4)
    expect(boosted.loud).toBeLessThan(0)
    expect(boosted.peak).toBeLessThanOrEqual(.891)
  }
})
