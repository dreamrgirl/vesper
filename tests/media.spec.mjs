import { test, expect } from './browser.mjs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'

const url = pathToFileURL(resolve('release/Vesper.html')).href

test('hovering a local video previews a frame without moving playback or keeping a second decoder', async ({page})=>{
  await page.goto(url)
  await page.locator('#enter').click()
  await page.locator('#files').setInputFiles(resolve('.dev/media/video.webm'))
  const movie = page.locator('.picture video')
  await expect.poll(()=>movie.evaluate(v=>v.currentTime),{timeout:10000}).toBeGreaterThan(.1)
  await page.keyboard.press('Space')
  const start = await movie.evaluate(v=>v.currentTime)
  await page.locator('.timeline input').hover()
  await expect(page.locator('.seek-card canvas')).toBeVisible()
  expect(await movie.evaluate(v=>v.currentTime)).toBeCloseTo(start,1)
  await page.mouse.move(8,10)
  await expect(page.locator('.seek-card canvas')).toHaveCount(0)
})

test('H.264 MP4 has visible moving frames, plays external captions, and resumes after reopening',async({page})=>{
  const mp4 = resolve('.dev/media/secondary.mp4')
  await page.goto(url)
  await page.locator('#enter').click()
  const choose = () => page.locator('#files').setInputFiles([
    {name:'Colour Bars.mp4', mimeType:'video/mp4', buffer:readFileSync(mp4)},
    {name:'Colour Bars.vtt',mimeType:'text/vtt',buffer:Buffer.from('WEBVTT\n\n00:00.010 --> 00:17.900\nThe quick brown fox jumps\nover the lazy dog.')},
  ])
  await choose()
  const movie = page.locator('.picture video')
  await expect.poll(()=>movie.evaluate(v=>v.currentTime),{timeout:12000}).toBeGreaterThan(.25)
  expect(await movie.evaluate(v=>v.videoWidth)).toBe(480)
  await expect(page.locator('.captions')).toHaveText(/quick brown fox/)
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowRight')
  await expect.poll(()=>movie.evaluate(v=>v.currentTime)).toBeGreaterThanOrEqual(10)
  await page.keyboard.press('Escape')
  await expect(page.locator('#player')).toBeHidden()
  await page.reload()
  await page.locator('#enter').click()
  await choose()
  await expect.poll(()=>movie.evaluate(v=>v.currentTime)).toBeGreaterThanOrEqual(10)
  await expect(page.locator('.captions')).toHaveText(/quick brown fox/)
})

test('dropping a file on the entrance opens the local player directly', async ({page})=>{
  await page.goto(url)
  const bytes = readFileSync('.dev/media/video.webm').toString('base64')
  await page.evaluate(base64=>{
    const data = new DataTransfer()
    const bytes = Uint8Array.from(atob(base64),c=>c.charCodeAt(0))
    data.items.add(new File([bytes],'Home Movies.webm',{type:'video/webm'}))
    window.dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}))
  },bytes)
  await expect(page.locator('#entrance')).toHaveCount(0)
  await expect(page.locator('#player')).toBeVisible()
  await expect(page.locator('.now-playing')).toContainText('Home Movies')
  await expect.poll(()=>page.locator('.picture video').evaluate(v=>v.readyState)).toBeGreaterThanOrEqual(2)
})

test('touch controls remain reachable with a long caption, small screen and saved episode', async ({browser,server})=>{
  const page = await browser.newPage({ hasTouch:true, isMobile:true, viewport:{width:320,height:568},  reducedMotion:'reduce' })
  try {
    const {connect} = await import('./service.mjs')
    await connect(page,server)
    await page.goto(url)
    await page.locator('#enter').tap()
    await page.locator('.feature .primary').tap()
    const video = page.locator('.picture video')
    await expect.poll(()=>video.evaluate(v=>v.currentTime),{timeout:10000}).toBeGreaterThan(.3)
    await page.locator('[data-do=toggle]').tap()
    await page.locator('#sub-file').setInputFiles({
      name:'long.srt',mimeType:'text/plain',buffer:Buffer.from('1\n00:00:00,000 --> 00:00:34,000\nThis is a much longer subtitle line that wraps at narrow screen sizes.\nA second line stays above the controls.'),
    })
    await expect(page.locator('.captions')).toContainText('much longer')
    await page.locator('[data-do=captions]').tap()
    await page.locator('[data-do="size-2"]').tap()
    await expect.poll(()=>page.evaluate(()=>{
      const sub = document.querySelector('.captions')
      const rect = sub.getBoundingClientRect()
      return sub.scrollHeight<=sub.clientHeight + 1 && rect.top>=document.querySelector('#options').getBoundingClientRect().bottom
        && rect.bottom < document.querySelector('.timeline').getBoundingClientRect().top
    })).toBe(true)
    await page.locator('[data-do=captions]').tap()
    await page.locator('[data-do=back]').tap()
    await expect(page.locator('.feature .primary')).toContainText('Resume')
    const right = await page.locator('.feature .round').evaluate(el=>el.getBoundingClientRect().right)
    expect(right).toBeLessThanOrEqual(320)
    await page.locator('.feature [data-action=info]').tap()
    await page.locator('#details .remove-progress').tap()
    await expect(page.locator('[aria-label="Continue Watching"]')).toHaveCount(0)
  } finally { await page.close() }
})
