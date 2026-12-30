import { test, expect } from './browser.mjs'
import { checkProviders, low, extra, status } from './provider-check.mjs'
import { sources, pause } from './service.mjs'
import { button, current, play, ready, video } from './party-helpers.mjs'

const menu=page=>page.locator('#options')
const paths=server=>server.calls.map(c=>c.path)
async function open(page,server){
  await page.goto(server.base+'/vesper/')
  await page.locator('#enter').click()
  await play(page)
}

test('all five providers update an open phone menu and only a better original can take over',async({page,server})=>{
  await page.setViewportSize({width:390,height:844})
  await checkProviders(page,server,server.base+'/vesper/')
})

test('a late original can rescue an empty initial result',async({page,server})=>{
  const gate=Promise.withResolvers()
  server.config.resolve=async (_,query)=>{
    if(!query.has('after')) return {streams:[],source_status:status(0)}
    await gate.promise
    return {streams:[extra(0)],source_status:status(5)}
  }
  try {
    await open(page,server)
    await expect(page.locator('.error')).toContainText('Checking more providers')
    gate.resolve()
    await ready(page)
    await expect(page.locator('.error')).toBeHidden()
    await page.keyboard.press('a')
    await expect(menu(page).locator('button[aria-pressed=true]')).toContainText('VidFast')
  } finally {gate.resolve()}
})

test('a bogus late HD label rolls back to the original without playing the low copy',async({page,server})=>{
  const gate=Promise.withResolvers()
  server.config.resolve=async (_,query)=>{
    if(!query.has('after')) return {streams:[low],source_status:status(0)}
    await gate.promise
    return {streams:[extra(0,{play_url:'/media/video.mp4'})],source_status:status(5)}
  }
  await page.addInitScript(()=>{
    window.playHeights=[]
    document.addEventListener('playing',e=>window.playHeights.push(e.target.videoHeight),true)
  })
  try {
    await open(page,server)
    await ready(page)
    await page.keyboard.press('4')
    const at=await current(page)
    gate.resolve()
    await expect.poll(()=>paths(server).includes('/media/video.mp4')).toBe(true)
    await expect.poll(()=>video(page).evaluate(v=>v.videoHeight)).toBe(720)
    await ready(page)
    expect(await current(page)).toBeGreaterThanOrEqual(at-.3)
    expect(await page.evaluate(()=>window.playHeights)).not.toContain(360)
  } finally {gate.resolve()}
})

test('delayed providers respect a manual language and requests stop on close',async({page,server})=>{
  const gate=Promise.withResolvers(),end=Promise.withResolvers()
  server.config.resolve=async (_,query)=>{
    if(!query.has('after'))return {streams:[low,sources[3]],source_status:status(0)}
    if(query.get('after')==='0'){
      await gate.promise
      return {streams:[extra(0)],source_status:status(1)}
    }
    await end.promise
    return {streams:[extra(3)],source_status:status(2)}
  }
  try {
    await open(page,server)
    await ready(page)
    await page.keyboard.press('a')
    await menu(page).getByRole('button',{name:/French/}).click()
    await ready(page)
    gate.resolve()
    await expect.poll(()=>server.calls.some(c=>c.query.after==='1')).toBe(true)
    await page.keyboard.press('a')
    await expect(menu(page).locator('button[aria-pressed=true]')).toContainText('French')
    await expect(menu(page).getByRole('button',{name:/VidFast/})).toBeVisible()
    expect(paths(server)).not.toContain('/media/fullhd.mp4')
    await page.keyboard.press('Escape')
    await button(page,'back').click()
    await expect(page.locator('#player')).toBeHidden()
    end.resolve()
    await pause(350)
    expect(server.calls.some(c=>c.query.after==='2')).toBe(false)
  } finally {gate.resolve();end.resolve()}
})
