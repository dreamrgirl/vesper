import { test, expect } from './browser.mjs'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const url = pathToFileURL(resolve('release/Vesper.html')).href
const bytes = readFileSync('.dev/media/video.webm')
const local = name => ({name, mimeType:'video/webm', buffer:bytes})
const caption = (name, text) => ({name,mimeType:'text/plain',buffer:Buffer.from(text)})
const errors = new WeakMap()

test.beforeEach(async ({page}) => {
  errors.set(page,[])
  page.on('pageerror',err=>errors.get(page).push(err.message))
  page.on('request',request => { if (request.url().includes('upstream.invalid')) errors.get(page).push(request.url()) })
  await page.goto(url)
})
test.afterEach(async ({page}) => expect(errors.get(page)).toEqual([]))

const action = (page, name) => page.locator('#player .chrome [data-do="'+name+'"]')
const video = page => page.locator('#player video')
const position = page => video(page).evaluate(v=>v.currentTime)
const play = async page => {
  await page.locator('.feature .primary').click()
  await expect(video(page)).toBeVisible()
  await expect.poll(()=>position(page),{timeout:12000}).toBeGreaterThan(.08)
}
const enter = async page => {
  await page.locator('#enter').click()
  await expect(page.locator('#entrance')).toHaveCount(0)
  await expect(page.locator('#browse')).toBeVisible()
}
const pause = async page => {
  if (!(await video(page).evaluate(v=>v.paused))) {
    await page.mouse.move(95,105)
    await action(page,'toggle').click()
  }
  await expect.poll(()=>video(page).evaluate(v=>v.paused)).toBeTruthy()
}

test('entrance starts centered, expands to black, and reveals a one-click home', async ({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'})
  const b = page.locator('#enter')
  const rect = await b.boundingBox()
  expect(rect.x + rect.width/2).toBeCloseTo(640,0)
  expect(rect.y + rect.height/2).toBeCloseTo(400,0)
  await expect(page.locator('#app')).toHaveAttribute('inert','')
  await b.click()
  await expect(page.locator('#entrance')).toHaveClass(/leaving/)
  await expect(page.locator('#entrance')).toHaveCount(0)
  await expect(page.locator('.feature h1')).toHaveText('Season Test')
  await expect(page.locator('nav [aria-current]')).toHaveText('Home')
  await expect(page.locator('.shelf h2').first()).toHaveText('Trending Now')
  await page.locator('.shelf').first().locator('.tile-play').first().click()
  await expect(video(page)).toHaveAttribute('aria-label','Feature Test')
  await expect(action(page,'next')).toBeHidden()
  await expect(action(page,'episodes')).toHaveCount(0)
  await action(page,'back').click()
  await expect(page.locator('#player')).not.toBeVisible()
})

test('Browse, search, save, unsave and navigate by keyboard against the catalogue API', async ({page})=>{
  await page.keyboard.press('Enter')
  await expect(page.locator('#entrance')).toHaveCount(0)
  const rail = page.locator('.shelf').first()
  await rail.locator('.next').click()
  await expect.poll(()=>rail.locator('.rail').evaluate(el=>el.scrollLeft)).toBeGreaterThan(100)
  await rail.locator('.prev').click()
  await expect.poll(()=>rail.locator('.rail').evaluate(el=>el.scrollLeft)).toBe(0)
  await page.locator('.feature [data-action=save]').click()
  await page.locator('[data-page=list]').click()
  await expect(page.locator('.tile')).toHaveCount(1)
  await page.reload()
  await enter(page)
  await page.locator('[data-page=list]').click()
  await expect(page.locator('.tile')).toHaveCount(1)
  await page.locator('.tile').hover()
  await page.locator('.tile [data-action=save]').click()
  await expect(page.locator('.empty')).toContainText('empty')
  await page.keyboard.press('/')
  await page.locator('#query').fill('no such thing')
  await expect(page.locator('.empty')).toContainText('No matches')
  await page.locator('#query').fill('lookup')
  await expect(page.locator('.tile')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(page.locator('#player')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#query')).toHaveValue('lookup')
  await page.keyboard.press('Escape')
  await expect(page.locator('#query')).toBeHidden()
  await page.locator('nav [data-page=series]').click()
  await expect(page.locator('.tile')).toHaveCount(10)
  await page.locator('nav [data-page=movies]').click()
  await expect(page.locator('.tile')).toHaveCount(9)
})

test('seek, volume, play, pause, captions, speed and position across reopening', async ({page})=>{
  await enter(page)
  await play(page)
  await pause(page)
  const at = await position(page)
  await page.keyboard.press('ArrowRight')
  expect(await position(page)).toBeCloseTo(at+10,1)
  await action(page,'rewind').click()
  expect(await position(page)).toBeCloseTo(at,1)
  await action(page,'forward').click()
  expect(await position(page)).toBeCloseTo(at+10,1)
  await page.keyboard.press('ArrowLeft')
  expect(await position(page)).toBeCloseTo(at,1)
  await page.keyboard.press('m')
  expect(await video(page).evaluate(v=>v.muted)).toBeTruthy()
  await action(page,'mute').click()
  expect(await video(page).evaluate(v=>v.muted)).toBeFalsy()
  await page.keyboard.press('ArrowUp')
  expect(await video(page).evaluate(v=>v.volume)).toBeCloseTo(.85,2)
  await expect(page.locator('.captions')).toHaveText(/first time/)
  await page.keyboard.press('c')
  await expect(page.locator('.captions')).toBeEmpty()
  await page.keyboard.press('c')
  await expect(page.locator('.captions')).not.toBeEmpty()
  await action(page,'speed').click()
  await page.locator('[data-do="rate-1.5"]').click()
  expect(await video(page).evaluate(v=>v.playbackRate)).toBe(1.5)
  await page.keyboard.press('5')
  const halfway = await video(page).evaluate(v => v.duration / 2)
  expect(await position(page)).toBeCloseTo(halfway,1)
  await page.keyboard.press('Space')
  await expect.poll(()=>position(page)).toBeGreaterThan(halfway + .1)
  await page.keyboard.press('Space')
  await expect.poll(()=>video(page).evaluate(v=>v.paused)).toBeTruthy()
  const saved = await position(page)
  await page.keyboard.press('Escape')
  await expect(page.locator('#player')).not.toBeVisible()
  await expect(page.locator('.shelf h2').first()).toHaveText('Continue Watching')
  await page.reload()
  await enter(page)
  await page.locator('.shelf').first().locator('.tile-play').first().click()
  await expect.poll(()=>position(page)).toBeGreaterThanOrEqual(saved-.1)
  await action(page,'back').click()
  const row = page.locator('[aria-label="Continue Watching"]')
  await row.locator('.tile').hover()
  await row.locator('[data-action="forget"]').click()
  await expect(row).toHaveCount(0)
})

test('series picker and Next cross a season boundary with no phantom finale', async ({page})=>{
  await enter(page)
  await page.locator('.feature [data-action=info]').click()
  await expect(page.locator('#details .episode')).toHaveCount(4)
  await page.locator('#details select').selectOption('2')
  await expect(page.locator('#details .episode').first()).toContainText('Part 2.1')
  await page.locator('#details select').selectOption('1')
  await page.locator('#details .episode').last().click()
  await expect(page.locator('.now-playing')).toContainText('S1:E4')
  await action(page,'next').click()
  await expect(page.locator('.now-playing')).toContainText('S2:E1')
  await page.keyboard.press('e')
  await expect(page.locator('#options select')).toHaveValue('2')
  await page.locator('#options .episode').last().click()
  await expect(page.locator('.now-playing')).toContainText('S2:E4')
  await expect(action(page,'next')).toBeHidden()
  await page.keyboard.press('n')
  await expect(page.locator('.now-playing')).toContainText('S2:E4')
  await expect.poll(()=>video(page).evaluate(v=>Number.isFinite(v.duration))).toBe(true)
  await video(page).evaluate(v=>{ v.currentTime=v.duration-.15 })
  await expect(page.locator('.end-screen')).toBeVisible()
  await expect(page.locator('.end-screen [data-do=next]')).toBeHidden()
  await page.locator('.end-screen [data-do=replay]').click()
  await expect(page.locator('.end-screen')).toBeHidden()
  await expect.poll(()=>position(page)).toBeLessThan(3)
})

test('local series upload-free playback with matching subtitles and optional autoplay', async ({page})=>{
  await enter(page)
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'),page.locator('#open').click()])
  expect(chooser.isMultiple()).toBeTruthy()
  await chooser.setFiles([
    local('Island.S02E01.Sunrise.webm'),local('Island.S01E02.Shelter.webm'),
    caption('Island.S01E02.Shelter.en.srt','1\r\n00:00:00,000 --> 00:00:32,500\r\n<i>வணக்கம்!</i>'),
  ])
  await expect(page.locator('.now-playing')).toContainText('S1:E2')
  await expect(page.locator('.captions')).toHaveText('வணக்கம்!')
  await expect.poll(()=>position(page)).toBeGreaterThan(.05)
  await action(page,'episodes').click()
  await page.locator('.autoplay').click()
  await expect(page.locator('.autoplay')).toHaveAttribute('aria-checked','true')
  await action(page,'episodes').click()
  await video(page).evaluate(v=>{ v.currentTime=v.duration-.25 })
  await expect(page.locator('.now-playing')).toContainText('S2:E1')
  await expect(action(page,'next')).toBeHidden()
  await expect(page.locator('.captions')).toBeEmpty()
  await action(page,'back').click()
  await expect(page.locator('[aria-label="On This Device"] .tile')).toHaveCount(1)
})

test('external WebVTT works, delay and size update, invalid subtitles leave the good track in place',async ({page})=>{
  await enter(page)
  await page.locator('#files').setInputFiles(local('Personal Video.webm'))
  await expect.poll(()=>position(page)).toBeGreaterThan(.1)
  await pause(page)
  await page.keyboard.press('Home')
  await action(page,'captions').click()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'),page.locator('[data-do=sub-file]').click()])
  await chooser.setFiles(caption('demo.vtt','WEBVTT\n\n00:00.000 --> 00:12.000 align:end\n&lt;hello&gt; Good morning.'))
  await expect(page.locator('.captions')).toHaveText('<hello> Good morning.')
  await action(page,'captions').click()
  const before = await page.locator('.captions').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))
  await page.locator('[data-do="size-2"]').click()
  expect(await page.locator('.captions').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThan(before)
  await page.locator('[data-do=later]').click()
  await expect(page.locator('.captions')).toBeEmpty()
  await page.locator('[data-do=sync]').click()
  await expect(page.locator('.captions')).not.toBeEmpty()
  await page.locator('#sub-file').setInputFiles(caption('broken.vtt','bad contents'))
  await expect(page.locator('.notice')).toContainText('No timed captions')
  await expect(page.locator('.captions')).toHaveText('<hello> Good morning.')
})

test('unsupported media shows a recovery action and can be replaced', async ({page})=>{
  await enter(page)
  await page.locator('#files').setInputFiles({name:'broken.mp4',mimeType:'video/mp4',buffer:Buffer.from('bad data')})
  await expect(page.locator('.error')).toBeVisible()
  const [picker] = await Promise.all([page.waitForEvent('filechooser'),page.locator('.error [data-do=open]').click()])
  await picker.setFiles(local('Good.webm'))
  await expect(page.locator('.error')).not.toBeVisible()
  await expect.poll(()=>position(page)).toBeGreaterThan(.05)
})

test('player controls auto-hide, seek by dragging, and fullscreen toggles with the keyboard', async ({page})=>{
  await enter(page)
  await play(page)
  await page.mouse.move(700,400)
  await expect(page.locator('#player')).toHaveClass(/quiet/)
  await page.mouse.move(730,395)
  await expect(page.locator('#player')).not.toHaveClass(/quiet/)
  const rect = await page.locator('.timeline input').boundingBox()
  await page.mouse.click(rect.x + rect.width*.7,rect.y+rect.height/2)
  await expect.poll(()=>position(page)).toBeGreaterThan(24)
  await page.keyboard.press('f')
  await expect.poll(()=>page.evaluate(()=>!!document.fullscreenElement)).toBe(true)
  await page.keyboard.press('f')
  await expect.poll(()=>page.evaluate(()=>!!document.fullscreenElement)).toBe(false)
})

for (const [width,height] of [[1440,900],[390,844],[320,568],[844,390],[768,1024]]) {
  test('captions stay clear of the timeline and open menus at '+width+'×'+height,async ({page})=>{
    await page.setViewportSize({width,height})
    await enter(page)
    await play(page)
    await pause(page)
    await expect(page.locator('.captions')).not.toBeEmpty()
    for (const menu of ['captions','episodes','speed','audio','quality']) {
      await action(page,menu).click()
      const results = await page.evaluate(()=>{
        const box = selector=>document.querySelector(selector).getBoundingClientRect()
        const sub = box('.captions'), panel = box('#options'), timeline = box('.timeline')
        return {
          onScreen:sub.left>=0 && sub.top>=0 && sub.right<=innerWidth+.5 && sub.bottom<=timeline.top,
          noOverlap:panel.left>=sub.right-.5 || panel.bottom<=sub.top+.5,
          pageFits:document.documentElement.scrollWidth<=innerWidth,
          color:getComputedStyle(document.querySelector('.captions')).color,
        }
      })
      expect(results).toEqual({onScreen:true,noOverlap:true,pageFits:true,color:'rgb(255, 255, 255)'})
    }
  })
}

test('Anime switches series and movies, loads more, and plays with its TMDB id and Japanese original', async ({page,server})=>{
  await enter(page)
  await page.locator('nav [data-page=anime]').click()
  await expect(page.locator('nav [aria-current]')).toHaveText('Anime')
  await expect(page.locator('.anime-heading h1')).toHaveText('Anime')
  await expect(page.locator('.tile')).toHaveCount(3)
  await expect(page.locator('.tile').first()).toContainText('Anime series 1')
  expect(server.calls.filter(c=>c.path==='/api/anime').at(-1).query).toMatchObject({type:'tv',page:'1'})
  await page.locator('[data-anime=movie]').click()
  await expect(page.locator('[data-anime=movie]')).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('.tile').first()).toContainText('Anime film 1')
  await expect(page.locator('.tile')).toHaveCount(3)
  await page.locator('[data-action=more]').click()
  await expect(page.locator('.tile')).toHaveCount(4)
  await expect(page.locator('[data-action=more]')).toHaveCount(0)
  expect(server.calls.filter(c=>c.path==='/api/anime').at(-1).query).toMatchObject({type:'movie',page:'2'})
  await page.locator('[data-anime=tv]').click()
  await expect(page.locator('.tile')).toHaveCount(3)
  await expect(page.locator('.tile').first()).toContainText('Anime series 1')
  await page.locator('.tile .tile-play').first().click()
  await expect(video(page)).toHaveAttribute('aria-label','Anime series 1')
  await expect.poll(()=>server.calls.some(c=>c.path==='/api/resolve')).toBe(true)
  expect(server.calls.find(c=>c.path==='/api/resolve').query).toMatchObject({type:'tv',tmdb:'500',orig:'ja'})
})

for (const [width,height] of [[320,568],[390,844],[661,600],[768,1024],[900,800],[1024,768],[1081,800],[1280,800]]) {
  test('header navigation with Anime fits at '+width+'×'+height, async ({page})=>{
    await page.setViewportSize({width,height})
    await enter(page)
    await page.locator('nav [data-page=anime]').click()
    await expect(page.locator('.anime-heading')).toBeVisible()
    const fit = await page.evaluate(()=>{
      const r = s=>[...document.querySelectorAll(s)].map(e=>e.getBoundingClientRect())
      const buttons = r('nav button'), header = r('#header')[0], actions = r('.actions button,.actions input')
      const overlap = (a,b)=>a.left<b.right-.5 && b.left<a.right-.5 && a.top<b.bottom-.5 && b.top<a.bottom-.5
      return {
        pageFits:document.documentElement.scrollWidth<=innerWidth,
        count:buttons.length, hidden:buttons.filter(b=>b.width<1).length,
        inside:buttons.every(b=>b.left>=-.5 && b.right<=innerWidth+.5 && b.bottom<=header.bottom+1),
        actionsInside:actions.every(b=>b.right<=innerWidth+.5),
        noNavOverlap:buttons.every((a,i)=>buttons.every((b,j)=>i===j||!overlap(a,b))),
        noActionOverlap:buttons.every(a=>actions.every(b=>b.width===0||!overlap(a,b))),
        switchInside:r('.anime-heading, .anime-heading [role=group]').every(b=>b.right<=innerWidth+.5),
      }
    })
    expect(fit).toEqual({pageFits:true,count:5,hidden:0,inside:true,actionsInside:true,noNavOverlap:true,noActionOverlap:true,switchInside:true})
  })
}
