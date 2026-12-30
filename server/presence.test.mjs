import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { createServer, get } from 'node:http'
import { once } from 'node:events'
import { presence } from './presence.mjs'

const origin = 'https://dreamrgirl.github.io'
const viewer = {name:'Maya',browser:'a'.repeat(32),tab:'b'.repeat(32),state:'browsing',seq:1}
const movie = {...viewer,state:'playing',title:'Example movie'}
async function setup(t,settings={}) {
  let now=100000
  const token=randomBytes(32).toString('hex')
  const verifier=createHash('sha256').update(token).digest('hex')
  const sessions=presence({verifier,clock:()=>now,...settings})
  const server=createServer((req,res)=>sessions.handle(req,res,new URL(req.url,'http://localhost').pathname))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const base='http://127.0.0.1:'+server.address().port
  const write=(body,headers={})=>fetch(base+'/api/presence',{method:'POST',headers:{origin,...headers},
    body:typeof body==='string' ? body : JSON.stringify(body)})
  const read=(headers={},query='')=>new Promise((resolve,reject)=>{
    get(base+'/api/owner/viewers'+query,{headers:{authorization:'Bearer '+token,...headers}},async res=>{
      let text=''
      for await (const part of res.setEncoding('utf8')) text+=part
      resolve({code:res.statusCode,headers:res.headers,text})
    }).on('error',reject)
  })
  const report=async()=>JSON.parse((await read()).text)
  return {read,report,write,advance:ms=>{now+=ms},token,verifier}
}

test('only the authenticated native reader gets a report, with no CORS, identifiers or cache',async t=>{
  const {write,read,token,verifier}=await setup(t)
  const result=await write({...movie,url:'private',path:'secret',position:200,ip:'local'})
  assert.equal(result.status,204)
  assert.equal(await result.text(),'')
  assert.equal(result.headers.get('access-control-allow-origin'),origin)
  for(const headers of [{origin},{'sec-fetch-mode':'navigate'},{origin:'null'},{authorization:''},
    {authorization:'Bearer '+verifier},{authorization:'Bearer '+token.slice(1)}]) {
    const reply=await read(headers,'?token='+token)
    assert.equal(reply.code,404)
    assert.equal(reply.headers['access-control-allow-origin'],undefined)
    assert.equal(reply.text,'')
  }
  const owner=await read()
  assert.equal(owner.code,200)
  assert.equal(owner.headers['access-control-allow-origin'],undefined)
  assert.match(owner.headers['cache-control'],/no-store/)
  assert.deepEqual(JSON.parse(owner.text),{online:1,watching:1,viewers:[
    {name:'Maya',title:movie.title,state:'playing',secondsAgo:0}
  ]})
})

test('tabs count once, simultaneous same-name browsers stay separate, closing removes only that tab',async t=>{
  const {write,report,advance}=await setup(t)
  await write(movie)
  advance(1000)
  const next={...viewer,tab:'c'.repeat(32),state:'paused',title:'Different episode'}
  await write(next)
  await write({...viewer,tab:'d'.repeat(32),browser:'e'.repeat(32)})
  const data=await report()
  assert.equal(data.online,2)
  assert.equal(data.watching,1)
  assert.deepEqual(data.viewers.map(v=>v.name),['Maya','Maya'])
  assert.equal(data.viewers[0].title,movie.title)
  assert.equal(data.viewers[0].secondsAgo,1)
  await write({...movie,state:'left',seq:3})
  await write({...movie,seq:2})
  assert.equal((await report()).watching,0)
  assert.equal((await report()).viewers[0].state,'paused')
  await write({...movie,seq:4})
  assert.equal((await report()).watching,1)
  advance(90000)
  assert.deepEqual(await report(),{online:0,watching:0,viewers:[]})
})

test('denies unexpected origins, malformed updates, oversized content and unconfigured readers',async t=>{
  const {write,read,report}=await setup(t,{verifier:undefined})
  for(const value of ['https://unrelated.example','https://dreamrgirl.github.io.evil.test','null','http://localhost:5173'])
    assert.equal((await write(viewer,{origin:value})).status,403)
  assert.equal((await write(viewer,{'content-type':'application/json'})).status,415)
  assert.equal((await write('x'.repeat(1537))).status,413)
  for (const invalid of ['{','null',{...viewer,tab:'0'},{...viewer,seq:-1},{...viewer,state:'admin'},
    {...viewer,name:'\u202e \n '},{...viewer,browser:[viewer.browser]}]) assert.equal((await write(invalid)).status,400)
  assert.equal((await read()).code,404)
})

test('one small in-memory table caps outstanding sessions and releases stale entries',async t=>{
  const {write,report,advance}=await setup(t,{maxTabs:1})
  await write({...viewer,name:'  Zoë   J.  \u202e',title:'ignored while browsing'})
  const name=(await report()).viewers[0]
  assert.equal(name.name,'Zoë J.')
  assert.equal(name.title,'')
  const newTab={...movie,tab:'f'.repeat(32)}
  assert.equal((await write(newTab)).status,429)
  advance(90001)
  assert.equal((await write(newTab)).status,204)
  assert.equal((await report()).watching,1)
})
