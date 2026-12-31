import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { service, pause } from './service.mjs'

const origin = 'http://localhost:5173'
const url = s => s.base.replace('http:','ws:') + '/api/party'
const clock = {op:'sync',media:{type:'tv',id:33,season:1,episode:2},position:606,rate:1.5,playing:true}
const fixture = async (t, options) => {
  const s = await service(options)
  t.after(() => s.close())
  return s
}

async function open(s, message) {
  const socket = new WebSocket(url(s), {origin})
  const messages = []
  const send = value => socket.send(JSON.stringify(value))
  socket.on('message',bytes=>messages.push(JSON.parse(bytes.toString())))
  const take = async op => {
    for (let n=0; n<200; n++) {
      const i = messages.findIndex(m => m.op === op)
      if (i >= 0) return messages.splice(i,1)[0]
      await pause(5)
    }
    assert.fail('Missing ' + op + ' message')
  }
  await once(socket, 'open')
  send(message)
  return { socket, send, take, messages }
}

test('party clock is host-only, projects late starts and shares no credentials or URLs', async t=>{
  const s=await fixture(t)
  const host=await open(s,{op:'create'})
  const session=await host.take('joined')
  assert.match(session.code,/^[A-HJ-NP-Z2-9]{8}$/)
  assert.equal(session.id,0)
  assert.equal(session.clock.media,null)
  await host.take('roster')
  host.send({...clock,media:{...clock.media,url:'https://unshared.invalid/'},token:'private'})
  await pause(75)
  const guest=await open(s,{op:'join',code:session.code})
  const joined=await guest.take('joined')
  assert.ok(joined.clock.playing && joined.clock.position>606.03)
  assert.deepEqual(joined.clock.media,clock.media)
  assert.notEqual(joined.token,session.token)
  assert.equal(JSON.stringify(joined).includes(session.token),false)
  const roster=await host.take('roster')
  assert.deepEqual(roster.members,[{id:0,status:'ready'},{id:1,status:'ready'}])
  assert.equal(roster.limit,8)
  guest.send({...clock,media:null})
  host.send({...clock,media:{id:-1,type:'movie'}})
  host.send({...clock,rate:100})
  guest.send({op:'refresh'})
  assert.deepEqual((await guest.take('state')).media,clock.media)
  host.send({...clock,playing:false,position:15})
  assert.equal((await guest.take('state')).position,15)
  guest.send({op:'status',status:'blocked'})
  assert.equal((await host.take('roster')).members[1].status,'blocked')
  guest.send({op:'leave'})
  assert.equal((await host.take('roster')).members.length,1)
  host.send({op:'leave'})
  await host.take('ended')
  assert.equal(s.parties.stats().rooms,0)
})

test('shared controls relay only playback intent for the current title to a capable host', async t=>{
  const s=await fixture(t)
  const host=await open(s,{op:'create',shared:true})
  const {code,shared}=await host.take('joined')
  assert.equal(shared,true)
  const guest=await open(s,{op:'join',code,shared:true})
  assert.equal((await guest.take('joined')).shared,true)
  host.send(clock)
  await guest.take('state')
  const intent={op:'control',media:clock.media,action:'seek'}
  for(const bad of [{position:-1},{position:800000},{position:'2'},{action:'next'},
      {action:'play',media:{...clock.media,episode:999}},{action:'pause',media:null}])
    guest.send({...intent,...bad})
  guest.send({...clock,media:null})
  guest.send({...intent,position:15,rate:4,url:'private'})
  assert.deepEqual(await host.take('control'),{...intent,position:15})
  for (const action of ['pause','play']){
    guest.send({...intent,action,position:100})
    assert.deepEqual(await host.take('control'),{...intent,action})
  }
  guest.send({op:'refresh'})
  assert.deepEqual((await guest.take('state')).media,clock.media)
  host.send({...clock,jump:true,position:14})
  assert.equal((await guest.take('state')).jump,true)
  host.send({...clock,playing:false,waiting:true,position:15})
  assert.equal((await guest.take('state')).waiting,true)
  host.send({...clock,playing:true,waiting:true,position:15})
  assert.equal((await guest.take('state')).waiting,false)
  const legacy=await open(s,{op:'create'})
  const old=await legacy.take('joined')
  const visitor=await open(s,{op:'join',code:old.code,shared:true})
  assert.equal((await visitor.take('joined')).shared,false)
  legacy.send(clock)
  await visitor.take('state')
  visitor.send({...intent,action:'pause'})
  visitor.send({op:'refresh'})
  assert.equal((await visitor.take('state')).playing,true)
  assert.ok(!legacy.messages.some(m=>m.op==='control'))
})

test('host loss freezes time, reserves the seat and restores the room only with the private token', async t=>{
  const s=await fixture(t,{graceMs:500,size:2})
  const host=await open(s,{op:'create'})
  const {code,token}=await host.take('joined')
  const guest=await open(s,{op:'join',code})
  const seat=await guest.take('joined')
  host.send(clock)
  assert.ok((await guest.take('state')).playing)
  host.socket.terminate()
  const frozen=await guest.take('state')
  assert.equal(frozen.playing,false)
  const bad=await open(s,{op:'resume',code,token:'fake'})
  assert.equal((await bad.take('error')).reason,'missing')
  const excess=await open(s,{op:'join',code})
  assert.equal((await excess.take('error')).reason,'full')
  const back=await open(s,{op:'resume',code,token})
  const fresh=await back.take('joined')
  assert.equal(fresh.id,0)
  assert.ok(fresh.clock.playing && Math.abs(fresh.clock.position-frozen.position)<0.1)
  assert.ok((await guest.take('state')).playing)
  const moved=await open(s,{op:'resume',code,token:seat.token})
  assert.equal((await moved.take('joined')).id,1)
  assert.equal((await guest.take('error')).reason,'replaced')
  back.socket.terminate()
  assert.equal((await moved.take('ended')).reason,'ended')
  const expired=await open(s,{op:'join',code})
  assert.equal((await expired.take('error')).reason,'missing')
})

test('rooms are isolated, bounded, expire and reject other origins and binary frames',async t=>{
  const s=await fixture(t,{lifetimeMs:800,maxRooms:2})
  const denied=new WebSocket(url(s),{origin:'https://denied.invalid'})
  assert.match((await once(denied,'error'))[0].message,/403/)
  const a=await open(s,{op:'create'})
  const b=await open(s,{op:'create'})
  const c=await open(s,{op:'create'})
  const one=await a.take('joined')
  const two=await b.take('joined')
  assert.notEqual(one.code,two.code)
  assert.equal((await c.take('error')).reason,'busy')
  a.send(clock)
  const guest=await open(s,{op:'join',code:two.code})
  assert.equal((await guest.take('joined')).clock.media,null)
  guest.socket.send(Buffer.from('{}'))
  assert.equal((await guest.take('error')).reason,'invalid')
  assert.equal((await b.take('ended')).reason,'expired')
  assert.equal(s.parties.stats().rooms,0)
})
