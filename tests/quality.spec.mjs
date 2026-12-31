import { test, expect } from './browser.mjs'
import { sources, tracks } from './service.mjs'
import { button, current, ready, video } from './party-helpers.mjs'

const sdFile = {...sources[2],key:'sd-file',play_url:'/media/video.mp4'}
const falseMaster = {...sources[0],key:'wrong-label',play_url:'/media/fake.m3u8'}
const lowMaster = {...sources[0],key:'sd-master',play_url:'/media/sd.m3u8'}
async function start(page,server,streams) {
  if (streams?.length === 1) server.config.original=streams[0].language_code
  if (streams) server.config.resolve=()=>({streams,captions:tracks})
  await page.addInitScript(()=>{
    window.playedSizes=[]
    document.addEventListener('playing',e=>{
      const v=e.target
      if (v instanceof HTMLVideoElement) window.playedSizes.push([v.videoWidth,v.videoHeight])
    },true)
  })
  await page.goto(server.base+'/vesper/')
  await page.locator('#enter').click()
  await page.locator('.feature .primary').click()
}
const dimensions = page => video(page).evaluate(v=>[v.videoWidth,v.videoHeight])
const played = page => page.evaluate(()=>window.playedSizes)
const quality = async page => {
  await page.keyboard.press('q')
  await expect(page.locator('#options')).toBeVisible()
}
const capture = (page,label) => process.env.VESPER_SCREENSHOTS==='1' ?
  page.screenshot({path:'.dev/quality-'+label+'.png'}) : undefined

for (const source of sources.slice(0,2)) {
  test(source.kind+' chooses Full HD before the first media segment and keeps the floor after seeking',async({page,server})=>{
    await start(page,server,[source])
    await ready(page)
    await expect.poll(()=>current(page)).toBeGreaterThan(.4)
    expect(await dimensions(page)).toEqual([1920,1080])
    await page.keyboard.press('6')
    await expect.poll(()=>current(page)).toBeGreaterThan(21)
    await ready(page)
    await quality(page)
    await expect(button(page,'quality-best')).toHaveAttribute('aria-pressed','true')
    await expect(page.locator('#options')).toContainText('1920 × 1080')
    const segments = server.calls.map(c=>c.path)
    expect(segments.some(p=>/\/(?:s0_\d+\.ts|chunk-stream0-\d+\.m4s)$/.test(p))).toBe(true)
    expect(segments.filter(p=>/\/(?:s[12]_\d+\.ts|chunk-stream[12]-\d+\.m4s)$/.test(p))).toEqual([])
    expect((await played(page)).every(([w,h])=>w===1920 && h===1080)).toBe(true)
    await capture(page,source.kind)
  })
}

test('cinema crop retains 1920 × 800 and is labelled widescreen',async({page,server})=>{
  await page.setViewportSize({width:844,height:390})
  await start(page,server,[sources[3]])
  await ready(page)
  expect(await dimensions(page)).toEqual([1920,800])
  await expect(video(page)).toHaveCSS('object-fit','contain')
  await expect(button(page,'quality')).toHaveAccessibleName('Video quality (Q) · 1080p [Widescreen]')
  await quality(page)
  await expect(page.locator('#options')).toContainText('1080p [Widescreen]')
  await expect(page.locator('#options')).toContainText('1920 × 800')
  await capture(page,'cinema')
})

test('misleading 1080p HLS and MP4 labels cannot start a 360p picture, the next same-language HD wins',async({page,server})=>{
  await start(page,server,[falseMaster,sources[3],sdFile,sources[2]])
  await ready(page)
  await expect.poll(()=>current(page)).toBeGreaterThan(.3)
  const paths=server.calls.map(c=>c.path)
  expect(paths).toContain('/media/video.mp4')
  expect(paths).toContain('/media/fullhd.mp4')
  expect(paths).not.toContain('/media/cinema.mp4')
  expect(await dimensions(page)).toEqual([1920,1080])
  expect((await played(page)).every(([w,h])=>w===1920 && h===1080)).toBe(true)
})

for(const [index,ext] of [[0,'m3u8'],[1,'mpd']]) {
  test(ext+' starts with the higher bitrate at equal resolution and reports measured segments',async({page,server})=>{
    await start(page,server,[{...sources[index],play_url:'/media/backup.'+ext}])
    await ready(page)
    await expect.poll(()=>current(page)).toBeGreaterThan(.4)
    expect(await dimensions(page)).toEqual([1920,1080])
    const paths=server.calls.map(c=>c.path)
    expect(paths).not.toContain(index?'/media/chunk-stream1-00001.m4s':'/media/video1.m3u8')
    await quality(page)
    await expect(page.locator('.segment-rate')).toContainText(/\d+ kbps/)
  })
}

test('a falsely labelled HLS rendition can fall back to genuine HD on the same server',async({page,server})=>{
  await start(page,server,[{...sources[0],play_url:'/media/wrong-high.m3u8'}])
  await ready(page)
  await expect.poll(()=>current(page)).toBeGreaterThan(.2)
  const paths=server.calls.map(c=>c.path)
  expect(paths).toContain('/media/video1.m3u8')
  expect(paths).toContain('/media/video0.m3u8')
  expect(await dimensions(page)).toEqual([1920,1080])
  expect((await played(page)).every(([w,h])=>w===1920 && h===1080)).toBe(true)
})

test('a falsely labelled DASH representation can fall back to genuine HD on the same server',async({page,server})=>{
  await start(page,server,[{...sources[1],play_url:'/media/wrong-high.mpd'}])
  await ready(page)
  await expect.poll(()=>current(page)).toBeGreaterThan(.2)
  const paths=server.calls.map(c=>c.path)
  expect(paths).toContain('/media/init-stream1.m4s')
  expect(paths).toContain('/media/init-stream0.m4s')
  expect(await dimensions(page)).toEqual([1920,1080])
  expect((await played(page)).every(([w,h])=>w===1920 && h===1080)).toBe(true)
})

test('a partial SD result waits for the late HD candidate without starting SD or showing an error',async({page,server})=>{
  server.config.resolve=n=>n===1 ? {streams:[lowMaster],partial:true,wait_for_providers:true}
    : {streams:[lowMaster,sources[2]],partial:false,captions:tracks}
  await start(page,server)
  await expect.poll(()=>server.calls.some(c=>c.path==='/media/sd.m3u8')).toBe(true)
  await expect(page.locator('.error')).toBeHidden()
  await ready(page)
  await expect.poll(()=>current(page)).toBeGreaterThan(.2)
  expect(server.calls.some(c=>c.path.startsWith('/media/s1_'))).toBe(false)
  expect(await dimensions(page)).toEqual([1920,1080])
  expect((await played(page)).every(([w,h])=>w===1920 && h===1080)).toBe(true)
})

test('a mid-stream resolution drop resumes on another Full HD source at the current time',async({page,server})=>{
  await start(page,server,[{...sources[0],play_url:'/media/change.m3u8'},sources[2]])
  await ready(page)
  await expect.poll(()=>current(page)).toBeGreaterThan(.2)
  expect(await dimensions(page)).toEqual([1920,1080])
  expect(server.calls.some(c=>c.path==='/media/fullhd.mp4')).toBe(false)
  await expect.poll(()=>server.calls.some(c=>c.path==='/media/fullhd.mp4'),{timeout:11000}).toBe(true)
  await ready(page)
  expect(await current(page)).toBeGreaterThan(3.8)
  expect(await dimensions(page)).toEqual([1920,1080])
  await expect(page.locator('.captions')).toContainText('first time')
})

test('a native-only client chooses the filtered HLS URL and can explicitly opt back into Auto',async({page,server})=>{
  // Model a browser without MSE. Real H.264 files isolate URL choice from
  // the operating system's HLS decoder, which Chrome on Windows lacks.
  await page.addInitScript(()=>{
    for (const name of ['MediaSource','ManagedMediaSource','WebKitMediaSource']) {
      Object.defineProperty(window,name,{value:undefined,configurable:true})
    }
    const canPlay=HTMLMediaElement.prototype.canPlayType
    HTMLMediaElement.prototype.canPlayType=function(type) {
      return type==='application/vnd.apple.mpegurl' ? 'probably' : canPlay.call(this,type)
    }
  })
  await start(page,server,[{...sources[0],hd_play_url:'/media/cinema.mp4',play_url:'/media/video.mp4'}])
  await ready(page)
  expect(await dimensions(page)).toEqual([1920,800])
  expect(server.calls.some(c=>c.path==='/media/video.mp4')).toBe(false)
  await quality(page)
  await button(page,'quality-auto').click()
  await expect.poll(()=>dimensions(page)).toEqual([640,360])
  await ready(page)
})

test('enabling HLS Auto retains the decoded HD frame, pause position and current media attachment',async({page,server})=>{
  await start(page,server,[sources[0]])
  await ready(page)
  await expect.poll(()=>current(page)).toBeGreaterThan(.2)
  await page.keyboard.press('Space')
  await ready(page,false)
  const snapshot=()=>video(page).evaluate(v=>[v.currentSrc,v.currentTime,v.videoWidth,v.videoHeight])
  const before=await snapshot()
  await quality(page)
  await button(page,'quality-auto').click()
  await ready(page,false)
  expect(await snapshot()).toEqual(before)
  expect(server.calls.filter(c=>c.path==='/media/master.m3u8')).toHaveLength(1)
  await quality(page)
  await expect(button(page,'quality-auto')).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('#options')).toContainText('1920 × 1080')
  await button(page,'quality-hd').click()
  await ready(page,false)
  await expect.poll(()=>current(page)).toBeCloseTo(before[1],1)
  expect(await dimensions(page)).toEqual([1920,1080])
})

test('Best available plays the only original, and a manual 1080p floor still requires consent',async({page,server})=>{
  await page.setViewportSize({width:390,height:844})
  await start(page,server,[sdFile])
  await ready(page)
  expect(await dimensions(page)).toEqual([640,360])
  await quality(page)
  await button(page,'quality-hd').click()
  const error=page.locator('.error')
  await expect(error).toContainText('1080p unavailable')
  await expect(error).toContainText('640 × 360')
  expect((await played(page)).every(([w,h])=>w===640 && h===360)).toBe(true)
  await capture(page,'unavailable')
  await button(page,'allow-lower').click()
  await ready(page)
  expect(await dimensions(page)).toEqual([640,360])
  await quality(page)
  await expect(button(page,'quality-auto')).toHaveAttribute('aria-pressed','true')
  await page.keyboard.press('Escape')
  await page.keyboard.press('n')
  await expect(page.locator('.now-playing')).toContainText('S1:E2')
  await ready(page)
  await expect(error).toBeHidden()
  await quality(page)
  await expect(button(page,'quality-best')).toHaveAttribute('aria-pressed','true')
})
