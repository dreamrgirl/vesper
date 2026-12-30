import { expect } from '@playwright/test'
import { sources, tracks } from './service.mjs'
import { button, current, paused, play, ready, video } from './party-helpers.mjs'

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

// Do not open a real third-party browser on Windows. Inspect the live link
// at activation time, after the player's own handler has run.
export async function checkDenied(page,server,url) {
  server.config.original='en'
  server.config.resolve=()=>({
    streams:[low],captions:tracks,
    source_status:{...status(5,['VidFast','Videasy','VixSrc']),issues:{
      VidFast:'http_403',Videasy:'timeout',VixSrc:'https://invalid.example/private?secret=notpublic',
    }},
  })
  await page.goto(url)
  await page.locator('#enter').click()
  await play(page)
  await ready(page)
  await page.keyboard.press('a')
  const menu=page.locator('#options')
  const direct=menu.getByRole('link',{name:/Open VidFast/})
  await expect(direct).toContainText('Server access denied')
  await expect(direct).toContainText('May show ads')
  await expect(direct).toHaveAttribute('rel','noopener noreferrer')
  await expect(direct).toHaveAttribute('target','_blank')
  await expect(menu).toContainText('Request timed out')
  await expect(menu).not.toContainText('notpublic')
  await expect(menu.locator('button[aria-pressed=true]')).toContainText('English · Original')
  await video(page).evaluate(v=>{v.currentTime=9})
  await expect.poll(()=>current(page)).toBeGreaterThan(9)
  await page.evaluate(()=>{
    document.addEventListener('click',e=>{
      const a=e.target.closest('a.provider-link')
      if(a) { e.preventDefault(); window.activatedUrl=a.href }
    })
  })
  await direct.focus()
  await page.keyboard.press('Enter')
  await expect.poll(()=>paused(page)).toBe(true)
  const location=new URL(await page.evaluate(()=>window.activatedUrl))
  expect(location.origin).toBe('https://vidfast.vc')
  expect(location.pathname).toMatch(/^\/tv\/1\/\d+\/\d+$/)
  expect([...location.searchParams.keys()]).toEqual(['startAt'])
  expect(Math.abs(+location.searchParams.get('startAt')-await current(page))).toBeLessThan(1.1)
  await page.keyboard.press('Escape')
  await button(page,'back').click()
  await expect(page.locator('#player')).toBeHidden()
}
