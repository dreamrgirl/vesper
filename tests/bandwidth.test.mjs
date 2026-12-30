import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createPool} from '../server/prefetch.mjs'
import {resolutionQueue} from '../server/resolution.mjs'

test('one lookup starts the whole room while slower results are pending', async () => {
  let jobs = 0, finish = 0, cached
  const slow = Promise.withResolvers()
  const query = resolutionQueue({
    start: (_,publish) => {
      jobs++
      const state = [{key:'fast', original:true}]
      publish(state)
      return {state,done:slow.promise.then(() => state.push({key:'slow'}))}
    },
    snapshot: streams => ({streams:streams.slice()}),
    finish: (_,__,complete) => { finish++; return cached = complete },
    cached: () => cached,
  })
  const first = await Promise.all(Array.from({length:8},()=>query({},'episode',{budgetMs:2000})))
  assert.equal(jobs,1)
  assert.equal(finish,0)
  assert.ok(first.every(r=>r.streams.length === 1 && r.partial && r.wait_for_providers))
  const final = query({},'episode',{budgetMs:2000,complete:true})
  slow.resolve()
  const full = await final
  assert.equal(full.partial,false)
  assert.equal(full.streams.length,2)
  assert.equal((await query({},'episode',{budgetMs:2000})).cached,true)
  assert.equal(finish,1)
  assert.equal(jobs,1)
})

test('segment readers receive early bytes and independently replay a shared download',async () => {
  let count = 0
  const done = Promise.withResolvers()
  const pool = createPool({fetcher:async () => {
    count++
    return new Response(new ReadableStream({async start(controller) {
      controller.enqueue(Uint8Array.of(1,2))
      await done.promise
      controller.enqueue(Uint8Array.of(3,4))
      controller.close()
    }}),{headers:{'Content-Length':'4'}})
  }})
  const url = 'https://cdn.invalid/0.ts'
  const first = (await pool.get(url,{})).body.getReader()
  assert.deepEqual((await first.read()).value,Uint8Array.of(1,2))
  const followers = await Promise.all(Array.from({length:7},()=>pool.get(url,{})))
  await first.cancel()
  done.resolve()
  for (const response of followers) assert.deepEqual(await response.bytes(),Uint8Array.of(1,2,3,4))
  assert.deepEqual(await (await pool.get(url,{})).bytes(),Uint8Array.of(1,2,3,4))
  assert.equal(count,1)
  assert.equal(pool.stats().joined,7)
  assert.equal(pool.stats().hits,1)
})

test('cache partitions sessions, respects no-store and excludes oversized or partial bodies',async () => {
  let requests=0
  const pool=createPool({capacity:6,maxItem:4,fetcher:async (url,{headers}) => {
    requests++
    const size = url.endsWith('big') ? 6 : 3
    return new Response((headers.Cookie || 'x').repeat(size),{
      status:url.endsWith('range') ? 206 : 200,headers:{
        'Content-Length':String(size), 'Cache-Control':url.endsWith('once') ? 'no-store' :
          url.endsWith('personal') ? 'private' : url.endsWith('expired') ? 'public, max-age=0' : 'public',
      },
    })
  }})
  const read = async (path,cookie='a') => (await pool.get('https://cdn.invalid/'+path,{Cookie:cookie})).text()
  assert.equal(await read('base'),'aaa')
  assert.equal(await read('base','b'),'bbb')
  assert.equal(await read('base'),'aaa')
  assert.equal(requests,2)
  for (const key of ['big','range','once','personal','expired']) {
    await read(key)
    await read(key)
  }
  assert.equal(requests,12)
  await read('other')
  assert.equal(pool.stats().entries,2)
  await read('base','b')
  assert.equal(requests,14)
})

test('a real request takes priority over queued speculation without double fetching',async () => {
  const calls=[]
  const hold = Promise.withResolvers()
  const pool=createPool({parallel:3,perHost:2,fetcher:async url=>{
    calls.push(url)
    if (url.endsWith('second')) await hold.promise
    return new Response('ok',{headers:{'Content-Length':'2'}})
  }})
  const url='https://cdn.invalid/'
  const ahead = [url+'second',url+'third',url+'fourth']
  await (await pool.get(url+'first',{},ahead)).text()
  const third=await pool.get(url+'third',{})
  assert.equal(await third.text(),'ok')
  hold.resolve()
  assert.equal(await (await pool.get(url+'second',{})).text(),'ok')
  assert.deepEqual(calls,[url+'first',url+'second',url+'third'])
})
