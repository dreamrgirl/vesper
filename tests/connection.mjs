import { expect } from '@playwright/test'

// Use only a disposable test page. This seeds the connection setting left
// by the old Windows app without needing a real listener on port 8787.
export async function verifyUpgrade(page,server) {
  const local='http://localhost:8787'
  const custom='http://localhost:9876'
  const party='https://rooms.example.test'
  const marker=JSON.stringify({'movie:123':{elapsed:45}})
  const usage=[]
  let failDefault=true, localOnline=false
  const pattern='**/api/home'
  const handle=async route=>{
    const base=new URL(route.request().url()).origin
    usage.push(base)
    if (base===local && !localOnline || base===custom) return route.abort('connectionrefused')
    if (base!==local && failDefault) return route.fulfill({status:503,body:'Unavailable',headers:{'access-control-allow-origin':'*'}})
    return route.fulfill({json:server.config.home(),headers:{'access-control-allow-origin':'*'}})
  }
  await page.route(pattern,handle)
  const seed=async base=>{
    await page.evaluate(({base,party,marker})=>{
      localStorage.setItem('vesper.apiBase',JSON.stringify(base))
      localStorage.removeItem('vesper.localApiChosen')
      localStorage.setItem('vesper.partyBase',JSON.stringify(party))
      localStorage.setItem('vesper.positions',marker)
    },{base,party,marker})
    usage.length=0
    await page.reload()
    await page.locator('#enter').click()
  }
  const current=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('vesper.apiBase')))
  const home=()=>expect(page.locator('.feature h1')).toHaveText('Season Test')
  const failed=()=>expect(page.locator('.catalogue-status[role=alert]')).toBeVisible()
  try {
    // A just-attached WebView can still have its initial catalogue request
    // in flight. Settle one clean intercepted navigation before measuring.
    await page.reload()
    await page.locator('.catalogue-status[role=alert]').waitFor({state:'attached'})
    await seed(local)
    await failed()
    expect(await current()).toBe(local)
    expect(usage[0]).toBe(local)
    const hosted=usage[1]
    expect(hosted).toMatch(/^https:\/\//)
    failDefault=false
    await page.locator('[data-action=retry]').click()
    await home()
    expect(await current()).toBe('')
    expect(usage.slice(-2)).toEqual([local,hosted])
    expect(await page.evaluate(()=>localStorage.getItem('vesper.positions'))).toBe(marker)
    await page.locator('#configure').click()
    await expect(page.locator('#api-url')).toHaveValue('')
    await expect(page.locator('#api-url')).toHaveAttribute('placeholder',hosted)
    await expect(page.locator('#party-url')).toHaveValue(party)
    // Re-entering localhost intentionally must opt out of automatic migration.
    await page.locator('#api-url').fill(local)
    usage.length=0
    await page.locator('#connection [type=submit]').click()
    await page.locator('#enter').click()
    await failed()
    expect(usage).toEqual([local])
    expect(await current()).toBe(local)
    await page.locator('[data-action=default-api]').click()
    await page.locator('#enter').click()
    await home()
    expect(await current()).toBe('')
    expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('vesper.partyBase')))).toBe(party)
    await seed(custom)
    await failed()
    expect(usage).toEqual([custom])
    expect(await current()).toBe(custom)
    localOnline=true
    await seed(local)
    await home()
    expect(usage).toEqual([local])
    expect(await current()).toBe(local)
    console.log('Windows connection upgrade passed. Stale, offline, intentional and working local settings checked.')
  } finally {
    await page.unroute(pattern,handle)
    await page.evaluate(()=>{
      for(const key of ['apiBase','partyBase','localApiChosen','positions']) localStorage.removeItem('vesper.'+key)
    })
  }
}
