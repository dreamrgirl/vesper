import { expect } from '@playwright/test'

export const video = page => page.locator('#player .picture video')
export const current = page => video(page).evaluate(v=>v.currentTime)
export const paused = page => video(page).evaluate(v=>v.paused)
export const button = (page,action) => page.locator('#player [data-do="'+action+'"]:visible').first()
export const play = page => page.locator('.feature .primary').click()
export async function ready(page,playing=true) {
  await expect(video(page)).toBeVisible({timeout:12000})
  await expect.poll(() => video(page).evaluate(v=>v.readyState),{timeout:15000}).toBeGreaterThanOrEqual(2)
  await expect.poll(() => paused(page)).toBe(!playing)
}
export async function synced(host,guest,tolerance=.85) {
  await expect.poll(async () => {
    const [a,b]=await Promise.all([current(host),current(guest)])
    return Math.abs(a-b)
  },{timeout:8000}).toBeLessThan(tolerance)
}
export async function menu(page) {
  if (await video(page).count()) {
    await page.mouse.move(36,60)
    await button(page,'party').click()
  } else await page.locator('#party-entry').click()
  await expect(page.locator('#party')).toBeVisible()
}
export async function create(page) {
  await menu(page)
  await page.locator('#party-create').click()
  await expect(page.locator('#party-members')).toContainText('Host (you)')
  const code=await page.locator('#party-code strong').innerText()
  expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/)
  return code
}
export async function join(page,code) {
  await menu(page)
  await page.locator('#party-input').fill(code)
  await page.locator('#party-join button').click()
}
export async function leave(page) {
  await menu(page)
  await page.locator('#party-leave').click()
  await expect(page.locator('#party')).toBeHidden()
}
export const back = page => page.locator('#party-return').click()
