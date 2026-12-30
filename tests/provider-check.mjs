import { expect } from '@playwright/test'
import { sources, tracks } from './service.mjs'
import { button, current, play, ready, video } from './party-helpers.mjs'

export const names = ['VidFast','Videasy','VixSrc','VidSpark','RiveStream']
export const status = (checked,unavailable=[]) => ({checked,pending:names.slice(checked),unavailable})
export const low = {...sources[2],key:'early',width:1280,height:720,play_url:'/media/original720.mp4'}
export const extra = (i,overrides={}) => ({
  ...sources[2],key:names[i]+':main',provider:names[i].toLowerCase(),providerName:undefined,server:'main',...overrides,
})

// The first stream plays immediately. No source requests can restart the
// resolver, drop captions, unpause the viewer or load an unselected dub.
export async function checkProviders(page,server,url) {
  const start=server.calls.length
  const gates=names.map(()=>Promise.withResolvers())
  server.config.original='en'
  server.config.resolve=async (_,query)=>{
    if (!query.has('after')) return {streams:[low],captions:tracks,source_status:status(0)}
    const i=Number(query.get('after'))
    await gates[i].promise
    const entries=[
      [extra(0,{language:'Tamil',language_code:'ta',original:false,play_url:'/media/cinema.mp4'})],
      [],
      [extra(2,{bandwidth:2150000})],
      [extra(3,{language:null,language_code:null,original:null,play_url:'/media/secondary.mp4'})],
      [extra(4,{width:1920,height:800,play_url:'/media/cinema.mp4'})],
    ]
    return {streams:entries[i],source_status:status(i+1,i ? ['Videasy'] : [])}
  }
  try {
    await page.goto(url)
    await page.locator('#enter').click()
    await play(page)
    await ready(page)
    expect(await video(page).evaluate(v=>v.videoHeight)).toBe(720)
    await page.keyboard.press('k')
    await page.keyboard.press('3')
    await expect.poll(()=>current(page)).toBeGreaterThan(9)
    const at=await current(page)
    await page.keyboard.press('a')
    const options=page.locator('#options')
    for(const name of names) await expect(options).toContainText(name)
    await expect(options).toContainText('Checking providers')
    gates[0].resolve()
    await expect(options.getByRole('button',{name:/VidFast/})).toContainText('Tamil · Dub')
    expect(await video(page).evaluate(v=>v.videoHeight)).toBe(720)
    gates[1].resolve()
    await expect(options).toContainText('No source found')
    gates[2].resolve()
    await expect.poll(()=>video(page).evaluate(v=>v.videoHeight),{timeout:12000}).toBe(1080)
    await ready(page,false)
    await expect.poll(async()=>Math.abs(await current(page)-at)).toBeLessThan(.5)
    await expect(options.locator('button[aria-pressed=true]')).toContainText('VixSrc')
    await expect(options.locator('button[aria-pressed=true]')).toContainText('2.1 Mbps')
    gates[3].resolve()
    gates[4].resolve()
    await expect(options).not.toContainText('Checking providers')
    await expect(options.getByRole('button',{name:/VidSpark/})).toContainText('Unknown language')
    await expect(options.getByRole('button',{name:/RiveStream/})).toContainText('English · Original')
    await expect(options.locator('button[aria-pressed=true]')).toContainText('VixSrc')
    await expect(page.locator('.captions')).toContainText('The first time')
    const calls=server.calls.slice(start)
    expect(calls.filter(c=>c.path==='/api/resolve').map(c=>c.query.after)).toEqual([undefined,'0','1','2','3','4'])
    expect(calls.some(c=>c.path==='/media/cinema.mp4'||c.path==='/media/secondary.mp4')).toBe(false)
    await page.keyboard.press('Escape')
    await button(page,'back').click()
    await expect(page.locator('#player')).toBeHidden()
  } finally {gates.forEach(g=>g.resolve())}
}
