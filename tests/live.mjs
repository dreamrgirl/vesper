// Read metadata and artwork from the configured service without starting a movie.
import { chromium, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function verifyCatalogue(page) {
  const api = []
  page.on('response',r => { if (/\/api\/(home|browse|search|season|title)/.test(r.url())) api.push([r.status(),r.url().split('/api/')[1].split('?')[0]]) })
  page.on('pageerror',e=>console.log('Runtime error',e.message))
  await page.waitForSelector('#enter svg')
  await page.locator('#enter').click()
  await expect(page.locator('.feature')).toBeVisible({timeout:80000})
  console.log('Home',await page.locator('.feature h1').innerText(),'shelves',await page.locator('.shelf').count())
  await mkdir('.dev/captures',{recursive:true})
  async function shoot(what) {
    if (!process.env.VESPER_LIVE_SHOTS) return
    await page.waitForTimeout(900)
    await page.screenshot({path:'.dev/captures/'+what+'.jpg',type:'jpeg',quality:87})
  }
  await expect.poll(()=>page.locator('.backdrop').evaluateAll(images=>images[0]?.naturalWidth||0),{timeout:14000}).toBeGreaterThan(0)
  await shoot('home')
  await page.locator('[data-page=series]').click()
  await expect(page.locator('.tiles .tile').first()).toBeVisible({timeout:16000})
  await shoot('series')
  const first = page.locator('.tiles .tile').first()
  await first.hover()
  await first.locator('[data-action=info]').click()
  await expect(page.locator('#details .episode').first()).toBeVisible({timeout:23000})
  console.log('Season 1',await page.locator('#details .episode').count(),'episodes')
  await shoot('details')
  await page.keyboard.press('Escape')
  await expect(page.locator('#details')).toBeHidden()
  await page.locator('[data-page=movies]').click()
  await expect(page.locator('.tiles .tile[data-id^="movie:"]').first()).toBeVisible({timeout:16000})
  await page.locator('#find').click()
  await page.locator('#query').fill('journey')
  await expect(page.locator('.tiles .tile').first()).toBeVisible({timeout:16000})
  console.log('Search results',await page.locator('.tile').count())
  console.log('Catalogue requests',api)
  if (process.env.VESPER_LIVE_SHOTS && page.url().startsWith('file:')) {
    await page.locator('#clear').click()
    await page.locator('nav [data-page=home]').click()
    await page.setViewportSize({width:390,height:844})
    await shoot('mobile-home')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const browser = await chromium.launch({channel:process.env.BROWSER || 'chrome',headless:true})
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
    page.on('requestfailed',r=>{ if (r.url().includes('/api/')) console.log('API',r.failure()) })
    await page.goto(pathToFileURL(resolve('release/Vesper.html')).href)
    await verifyCatalogue(page)
  } finally { await browser.close() }
}
