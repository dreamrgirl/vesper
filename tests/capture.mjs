// Exercise the standalone build against the local signal generator.
import { service, connect } from './service.mjs'
import { chromium } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdir } from 'node:fs/promises'

const url = pathToFileURL(resolve('release/Vesper.html')).href
const browser = await chromium.launch({channel:process.env.BROWSER || 'chrome',headless:true})
const server = await service()
const dir = '.dev/captures'
await mkdir(dir,{recursive:true})
const sizes = {desktop:[1440,900],app:[1270,740],mobile:[390,844],small:[320,568],wide:[1920,1080],tablet:[768,1024],landscape:[844,390]}
const only = process.argv.slice(2)
try {
  for (const [size,[width,height]] of Object.entries(sizes)) {
    if (only.length && !only.includes(size)) continue
    const page = await browser.newPage({viewport:{width,height},hasTouch:width<700 || height<500})
    await connect(page,server)
    page.on('pageerror',err => console.error(size,err))
    page.on('console',msg => { if (['warning','error'].includes(msg.type())) console.log(msg.type(), msg.text().slice(0,160)) })
    const shot = async name => {
      await page.waitForTimeout(320)
      await page.screenshot({path:dir + '/' + size + '-' + name + '.png'})
    }
    page.setDefaultTimeout(12000)
    await page.goto(url)
    await page.evaluate(() => document.fonts.ready)
    await shot('entry')
    await page.locator('#enter').click()
    await page.locator('#entrance').waitFor({state:'detached'})
    await page.mouse.move(1,1)
    await page.waitForTimeout(300)
    await shot('home')
    console.log(size,await page.evaluate(() => ({
      w:document.documentElement.scrollWidth, missing:[...document.images].filter(x=>x.complete&&!x.naturalWidth).length,
      buttons:document.querySelectorAll('button').length, header:document.querySelector('#header').offsetHeight,
      rail: document.querySelector('.shelf').getBoundingClientRect().top
    })))
    await page.getByRole('button',{name:'More Info',exact:true}).click()
    await shot('info')
    await page.keyboard.press('Escape')
    await page.locator('#details').waitFor({state:'hidden'})
    await page.locator('.feature .primary').click()
    await page.locator('#player video').waitFor()
    await page.waitForFunction(()=>document.querySelector('#player video').currentTime > .25)
    console.log(size,await page.locator('video').evaluate(v=>[v.currentTime,v.duration,v.readyState,v.error?.message]))
    await page.keyboard.press('Space')
    await page.mouse.move(1,1)
    await shot('play')
    await page.locator('[data-do="captions"]').click()
    await shot('subtitles')
    await page.locator('[data-do="audio"]').click()
    await shot('audio')
    await page.locator('[data-do="quality"]').click()
    await shot('quality')
    await page.locator('[data-do="episodes"]').click()
    await shot('episodes')
    await page.close()
  }
} finally { await browser.close(); await server.close() }
