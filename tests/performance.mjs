import { service, connect } from './service.mjs'
import { chromium } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const server = await service()
const browser = await chromium.launch({ channel: process.env.BROWSER || 'chrome',headless:true })
try {
  const page = await browser.newPage({viewport:{width:1280,height:800}})
  await connect(page,server)
  const file = pathToFileURL(resolve('release/Vesper.html')).href
  const measurements = []
  await page.addInitScript(() => {
    const mark = name => performance.mark(name)
    document.addEventListener('click',e=>{
      if (e.target.closest('#enter')) mark('start')
      if (e.target.closest('.feature .primary')) mark('play')
    },true)
    document.addEventListener('playing',()=>mark('playing'),true)
    new MutationObserver((_,observer)=>{
      if (document.querySelector('#enter svg') && document.querySelector('.feature')) {
        mark('entrance')
        observer.disconnect()
      }
    }).observe(document,{childList:true,subtree:true})
    new MutationObserver((_,observer)=>{
      if (performance.getEntriesByName('start').length && !document.querySelector('#entrance')) {
        mark('home')
        observer.disconnect()
      }
    }).observe(document,{childList:true,subtree:true})
  })
  for (let n=0; n<3; n++) {
    await page.goto(file)
    await page.locator('#enter').click()
    await page.locator('#entrance').waitFor({state:'detached'})
    await page.locator('.feature .primary').click()
    await page.waitForFunction(()=>performance.getEntriesByName('playing').length>0)
    measurements.push(await page.evaluate(()=>{
      const at = name=>performance.getEntriesByName(name)[0].startTime
      return {
        loadToReadyMs:Math.round(at('entrance')),
        entryAnimationMs:Math.round(at('home')-at('start')),
        playToPlayingMs:Math.round(at('playing')-at('play')),
      }
    }))
    await page.goto('about:blank')
  }
  console.table(measurements)
} finally { await browser.close(); await server.close() }
