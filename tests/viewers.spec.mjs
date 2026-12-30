import { test as base, expect } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { connect, service, sources } from './service.mjs'
import { button, play, ready, video } from './party-helpers.mjs'

const test = base.extend({
  server:async ({page},use)=>{
    const server = await service()
    server.config.resolve = () => ({streams:[sources[2]],captions:[]})
    await connect(page,server,server,false)
    try { await use(server) } finally { await server.close() }
  },
})
const site = server => server.base + '/vesper/'
const profile = page => page.evaluate(() => JSON.parse(localStorage.getItem('vesper.viewer')))
const writes = server => server.calls.filter(c => c.path === '/api/presence')
const people = server => server.report().then(data => data.viewers.map(v => [v.name,v.state,v.title]))
async function enter(page,server,name) {
  await page.goto(site(server))
  if (name) await page.locator('#viewer-name').fill(name)
  await page.locator('#enter').click()
  await expect(page.locator('#open-stream')).toBeVisible()
}
test('first visit requests a nickname, stores it in this browser, and lets the viewer edit it',async ({page,server})=>{
  await page.goto(site(server))
  const field = page.locator('#viewer-name')
  await expect(field).toBeVisible()
  await expect(page.locator('#viewer-note')).toContainText('site owner')
  expect(writes(server)).toHaveLength(0)
  await field.fill('  ')
  await page.keyboard.press('Enter')
  await expect(field).toHaveAttribute('aria-invalid','true')
  await expect(page.locator('#app')).toHaveAttribute('inert','')
  expect(writes(server)).toHaveLength(0)
  await field.pressSequentially('Maya  Rao ')
  await page.keyboard.press('Enter')
  await expect.poll(() => people(server)).toEqual([['Maya Rao','browsing','']])
  const original = await profile(page)
  expect(original.name).toBe('Maya Rao')
  expect(original.browser).toMatch(/^[0-9a-f]{32}$/)
  await page.reload()
  await expect(field).toBeHidden()
  await expect(page.locator('#viewer-change')).toContainText('Maya Rao')
  await page.locator('#viewer-change').press('Enter')
  await expect(field).toBeFocused()
  await field.fill('நிலா')
  await page.locator('#enter').click()
  await expect.poll(() => people(server)).toEqual([['நிலா','browsing','']])
  expect((await profile(page)).browser).toBe(original.browser)
})

test('catalogue playback, pause and return update the live list without sending a timeline',async ({page,server})=>{
  const updates=[]
  page.on('request',r => { if (r.url().endsWith('/api/presence')) updates.push(JSON.parse(r.postData())) })
  await enter(page,server,'Arun')
  await play(page)
  await ready(page)
  await expect.poll(() => people(server)).toEqual([['Arun','playing',expect.stringMatching(/Season Test.*S1.*E1/)]])
  await expect.poll(async () => (await server.report()).watching).toBe(1)
  for(let i=0;i<6;i++) await video(page).evaluate(v=>v.dispatchEvent(new Event('timeupdate')))
  const before = updates.length
  await expect.poll(() => video(page).evaluate(v => v.currentTime)).toBeGreaterThan(2)
  expect(updates.length).toBe(before)
  await page.keyboard.press('k')
  await expect.poll(() => people(server)).toEqual([['Arun','paused',expect.any(String)]])
  expect((await server.report()).watching).toBe(0)
  await button(page,'back').click()
  await expect.poll(() => people(server)).toEqual([['Arun','browsing','']])
  for (const update of updates) expect(Object.keys(update).every(k=>['name','browser','tab','seq','state','title'].includes(k))).toBe(true)
})

test('two tabs count once and a second browser with the same name counts separately',async ({page,server,browser})=>{
  await enter(page,server,'Ari')
  await play(page)
  await ready(page)
  const tab=await page.context().newPage()
  const other=await browser.newPage({reducedMotion:'reduce'})
  try {
    await connect(tab,server,server,false)
    await enter(tab,server)
    await expect.poll(() => writes(server).length).toBeGreaterThanOrEqual(3)
    expect((await profile(tab)).browser).toBe((await profile(page)).browser)
    await expect.poll(() => server.report()).toMatchObject({watching:1,online:1})
    await connect(other,server,server,false)
    await other.goto(site(server))
    await expect(other.locator('#viewer-name')).toBeVisible()
    await other.locator('#viewer-name').fill('Ari')
    await other.locator('#enter').click()
    await expect.poll(() => server.report()).toMatchObject({watching:1,online:2})
    expect((await profile(other)).browser).not.toBe((await profile(page)).browser)
    await tab.reload()
    await tab.locator('#viewer-change').click()
    await tab.locator('#viewer-name').fill('Alex')
    await tab.locator('#enter').click()
    await expect.poll(() => people(server)).toContainEqual(['Alex','playing',expect.any(String)])
    await expect.poll(() => people(server)).toContainEqual(['Ari','browsing',''])
    await other.goto('about:blank')
    await expect.poll(() => server.report()).toMatchObject({watching:1,online:1})
  } finally { await tab.close(); await other.close() }
})

test('pasted URLs and local filenames are never reported, and browser reads are denied',async ({page,server})=>{
  const updates=[]
  page.on('request',r=>{ if (r.url().endsWith('/api/presence')) updates.push(r.postData()) })
  await enter(page,server,'Jo')
  await page.locator('#open-stream').click()
  await page.locator('#stream-url').fill(server.base + '/media/fullhd.mp4?private=private-link-token')
  await page.keyboard.press('Enter')
  await ready(page)
  await expect.poll(() => people(server)).toEqual([['Jo','playing','Private video']])
  await button(page,'back').click()
  await expect.poll(() => people(server)).toEqual([['Jo','browsing','']])
  await page.locator('#files').setInputFiles(resolve('.dev/media/cinema.mp4'))
  await ready(page)
  await expect.poll(() => people(server)).toEqual([['Jo','playing','Private video']])
  expect(JSON.stringify(updates)).not.toMatch(/private-link-token|fullhd|cinema|\/media\/|localhost/i)
  const response=await page.evaluate(async()=>{
    const r=await fetch('/api/owner/viewers')
    return [r.status,await r.text()]
  })
  expect(response).toEqual([404,''])
  await page.goto('about:blank')
  await expect.poll(() => people(server)).toEqual([])
})

test('phone invite shows the name gate first and a presence outage never blocks playback',async ({page,server})=>{
  await page.setViewportSize({width:320,height:568})
  await page.goto(site(server)+'#party=ABCD-EFGH')
  await expect(page.locator('#viewer-name')).toBeVisible()
  await expect(page.locator('#enter')).toContainText('Join watch party')
  await expect(page.locator('#party')).toBeHidden()
  for(const [width,height] of [[320,568],[667,320],[390,844]]) {
    await page.setViewportSize({width,height})
    const boxes=await Promise.all(['#viewer-prompt','#enter','#viewer-note'].map(id=>page.locator(id).boundingBox()))
    expect(boxes[0].y).toBeGreaterThanOrEqual(0)
    expect(boxes[0].y+boxes[0].height).toBeLessThan(boxes[1].y)
    expect(boxes[1].y+boxes[1].height).toBeLessThan(boxes[2].y)
    expect(boxes[2].y+boxes[2].height).toBeLessThanOrEqual(height)
  }
  await page.route('**/api/presence',r=>r.abort())
  await enter(page,server,'Nia')
  await play(page)
  await ready(page)
  expect(writes(server)).toHaveLength(0)
})

test('native wrapper and standalone HTML have no name prompt or presence requests',async ({page,server})=>{
  const file=resolve('release/Vesper.html')
  await page.context().grantPermissions(['local-network-access'],{origin:'https://vesper.localhost'})
  const calls=[]
  page.on('request',r=>{if(r.url().endsWith('/api/presence'))calls.push(r.url())})
  await page.route('https://vesper.localhost/**',route=>route.fulfill({path:file,contentType:'text/html'}))
  for (const url of [pathToFileURL(file).href,'https://vesper.localhost/']) {
    await page.goto(url)
    await expect(page.locator('#viewer-name')).toBeHidden()
    await expect(page.locator('#viewer-change')).toBeHidden()
    await page.locator('#enter').click()
    await expect(page.locator('#open-stream')).toBeVisible()
    await play(page)
    await ready(page)
    await button(page,'back').click()
    await expect(page.locator('#player')).toBeHidden()
    expect(writes(server)).toHaveLength(0)
    expect(calls).toEqual([])
  }
})
