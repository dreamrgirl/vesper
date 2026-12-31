import { expect } from '@playwright/test'
import { button, current, paused, play, ready } from './party-helpers.mjs'

// Tap the final mix in parallel, leaving both the browser output and the
// player code intact. The fixture is quiet, deterministic pink noise.
export function observeMix() {
  const connect = AudioNode.prototype.connect
  const graphs = window.testGraphs = []
  AudioNode.prototype.connect = function(dest,...rest) {
    if (dest === this.context.destination) {
      let graph = graphs.find(g => g.ctx === this.context)
      if (!graph) {
        const meter = this.context.createAnalyser()
        meter.fftSize = 8192
        graph = {ctx:this.context,meter}
        graphs.push(graph)
      }
      connect.call(this,graph.meter)
    }
    return connect.call(this,dest,...rest)
  }
  window.mixLevel = () => {
    const meter = graphs.at(-1)?.meter
    if (!meter) return -1
    const samples = new Float32Array(meter.fftSize)
    meter.getFloatTimeDomainData(samples)
    return Math.sqrt(samples.reduce((total,n) => total+n*n,0)/samples.length)
  }
}

export const level = page => page.evaluate(()=>window.mixLevel())
const contexts = page => page.evaluate(()=>window.testGraphs.map(g=>g.ctx.state))
export const mode = (page,effect,strength='medium') => page.locator('#options [name="boost-'+effect+'"][value="'+strength+'"]')
export const saved = page => page.evaluate(()=>JSON.parse(localStorage.getItem('vesper.boost')))

export async function checkBoost(page,site) {
  await page.addInitScript(observeMix)
  await page.goto(site)
  await page.locator('#enter').click()
  await play(page)
  await ready(page)
  await expect.poll(()=>current(page)).toBeGreaterThan(.2)
  expect(await contexts(page)).toEqual([])
  // On a busy machine the controls may have faded by the time playback is ready.
  // Reveal them with the same pointer movement a viewer makes before clicking.
  await page.mouse.move(80,90)
  await expect(page.locator('#player')).not.toHaveClass(/quiet/)
  await button(page,'dialogue').click()
  await expect(mode(page,'dialogue','off')).toBeChecked()
  await mode(page,'dialogue').check()
  await expect.poll(()=>saved(page)).toEqual({dialogue:'medium',volume:'off'})
  await expect.poll(()=>level(page)).toBeGreaterThan(.00001)
  await expect(page.locator('.sound-boost p')).toContainText('voices')
  await expect(button(page,'audio')).toHaveAccessibleName(/Dialogue boost/)
  await page.keyboard.press('Escape')
  await page.keyboard.press('m')
  await expect.poll(()=>level(page)).toBe(0)
  await page.keyboard.press('m')
  await expect.poll(()=>level(page)).toBeGreaterThan(.00001)
  await page.keyboard.press('k')
  await expect.poll(()=>paused(page)).toBe(true)
  const at=await current(page)
  await page.keyboard.press('a')
  await mode(page,'volume','high').check()
  await expect.poll(()=>saved(page)).toEqual({dialogue:'medium',volume:'high'})
  expect(await paused(page)).toBe(true)
  expect(await current(page)).toBeCloseTo(at,1)
  for (const id of [1,2]) {
    if (id===2) await page.keyboard.press('a')
    const before=await current(page)
    await button(page,'source-'+id).click()
    await ready(page,false)
    expect(await current(page)).toBeCloseTo(before,0)
    await page.keyboard.press('k')
    await expect.poll(()=>level(page),{timeout:8000}).toBeGreaterThan(.00001)
    await page.keyboard.press('k')
    await expect.poll(()=>paused(page)).toBe(true)
    expect(await contexts(page)).toEqual(['running'])
  }
  await page.keyboard.press('b')
  await expect.poll(()=>saved(page)).toEqual({dialogue:'off',volume:'high'})
  await button(page,'back').click()
  await expect.poll(()=>contexts(page)).toEqual(['closed'])
  await play(page)
  await ready(page)
  await expect.poll(()=>level(page)).toBeGreaterThan(.00001)
  expect(await contexts(page)).toEqual(['closed','running'])
  await page.keyboard.press('a')
  await expect(mode(page,'volume','high')).toBeChecked()
  await mode(page,'volume','off').check()
  await expect.poll(()=>saved(page)).toEqual({dialogue:'off',volume:'off'})
  await expect(button(page,'audio')).not.toHaveAccessibleName(/boost/)
  await expect.poll(()=>level(page)).toBeGreaterThan(.00001)
  await page.keyboard.press('Escape')
  await button(page,'back').click()
  await expect.poll(()=>contexts(page)).toEqual(['closed','closed'])
}
