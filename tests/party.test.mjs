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

test('calls require enrolment, address only the other caller and invalidate old sessions', async t=>{
  const s=await fixture(t,{callOptions:{stun:'',turn:'turns:relay.invalid:443',secret:'private-test-key'}})
  const host=await open(s,{op:'create',shared:true})
  const {code,calls,token}=await host.take('joined')
  assert.equal(calls,true)
  const guest=await open(s,{op:'join',code,shared:true})
  const seat=await guest.take('joined')
  const observer=await open(s,{op:'join',code})
  const stranger=await open(s,{op:'create'})
  const join=async p=>{p.send({op:'call',active:true});return p.take('call-ready')}
  const {call:a,ice}=await join(host), {call:b}=await join(guest), {call:c}=await join(stranger)
  assert.equal(ice.length,1)
  assert.deepEqual(ice[0].urls,['turns:relay.invalid:443'])
  assert.ok(ice[0].credential && ice[0].username.endsWith(':'+a))
  assert.notEqual(a,token)
  assert.notEqual(b,seat.token)
  const sdp='v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na='+'x'.repeat(5800)
  const signal={op:'signal',from:a,to:b,description:{type:'offer',sdp}}
  host.send({...signal,token,url:'private',description:{...signal.description,extra:'private'}})
  assert.deepEqual(await guest.take('signal'),signal)
  const trickle={op:'signal',from:b,to:a,candidate:{candidate:'candidate:test',sdpMid:'1',sdpMLineIndex:1}}
  for(let i=0;i<40;i++) guest.send(trickle)
  for(let i=0;i<40;i++) assert.deepEqual(await host.take('signal'),trickle)
  guest.send({op:'refresh'})
  assert.equal((await guest.take('state')).media,null)
  stranger.send({...signal,from:c})
  observer.send({...trickle,from:b})
  host.send({...signal,from:c})
  host.send({...signal,description:{type:'answer',sdp}})
  host.send({...signal,description:{type:'offer',sdp:sdp+'\nm=application data'}})
  guest.send({...trickle,candidate:{candidate:'bogus',sdpMLineIndex:0}})
  guest.send({op:'camera',from:b,on:true})
  await pause(40)
  assert.ok(host.messages.some(m=>m.members?.some(p=>p.call===b && p.camera)))
  assert.equal(JSON.stringify(observer.messages).includes(ice[0].credential),false)
  assert.equal(JSON.stringify(observer.messages).includes('private-test-key'),false)
  guest.send({op:'call',active:false})
  const {call:d}=await join(guest)
  assert.notEqual(b,d)
  host.send(signal)
  const restored=await open(s,{op:'resume',code,token:seat.token})
  await restored.take('joined')
  host.send({...signal,to:d})
  await pause(40)
  for(const p of [host,restored,observer,guest,stranger]) assert.ok(!p.messages.some(m=>m.op==='signal'))
  assert.deepEqual(host.messages.filter(m=>m.op==='roster').at(-1).members[1],{id:1,status:'ready'})
})

const cloudOptions=(request,extra={})=>({callOptions:{
  stun:'stun:stun.example.org:3478',turn:'',cloudflare:{keyId:'test-key',token:'private-test-token',request,...extra}
}})
const relayResponse=username=>Response.json({iceServers:[
  {urls:['stun:stun.cloudflare.com:3478']},
  {urls:['turn:turn.cloudflare.com:3478?transport=udp','turns:turn.cloudflare.com:443?transport=tcp',
    'turn:turn.cloudflare.com:53?transport=udp','turn:untrusted.invalid:3478?transport=udp'],
    username,credential:'password-'+username,other:'unexpected'},
]},{status:201})
const callOn={op:'call',active:true},callOff={op:'call',active:false}

test('Turnix uses a server-only token and sends only browser-compatible relay credentials to each caller',async t=>{
  const requests=[]
  const urls=['turn:ap-south.turnix.io:3478?transport=udp','turn:ap-south.turnix.io:3478?transport=tcp',
    'turns:ap-south.turnix.io:443?transport=tcp']
  const s=await fixture(t,{callOptions:{stun:'',turn:'',turnix:{token:'private-turnix',request:async(url,options)=>{
    requests.push({url,options})
    return Response.json({iceServers:[
      {urls:['stun:stun.turnix.io:3478']},
      {username:'caller-'+requests.length,credential:'temporary-'+requests.length,
        urls:[...urls,'turns:ap-south.turnix.io:443?transport=udp','turn:ap-south.turnix.io.invalid:3478?transport=udp'],
        metadata:'never-forward'},
    ]})
  }}}})
  const host=await open(s,{op:'create'})
  const {code}=await host.take('joined')
  const guest=await open(s,{op:'join',code})
  await guest.take('joined')
  assert.equal(requests.length,0)
  for(const [index,client] of [host,guest].entries()){
    client.send(callOn)
    const ready=await client.take('call-ready')
    assert.deepEqual(ready.ice,[{urls,username:'caller-'+(index+1),credential:'temporary-'+(index+1)}])
    const {url,options}=requests[index]
    assert.equal(url,'https://turnix.io/api/v1/credentials/ice')
    assert.equal(options.method,'POST')
    assert.equal(options.redirect,'error')
    assert.deepEqual(options.headers,{Authorization:'Bearer private-turnix','Content-Type':'application/json'})
    assert.deepEqual(JSON.parse(options.body),{ttl:43200})
  }
  guest.send(callOff)
  guest.send({op:'refresh'})
  await guest.take('state')
  host.send({op:'leave'})
  await guest.take('ended')
  assert.equal(requests.length,2)
  assert.doesNotMatch(JSON.stringify([host.messages,guest.messages]),/temporary-|private-turnix|never-forward/)
})

test('Turnix quota and invalid tokens leave direct calls available without switching to Cloudflare',async t=>{
  for(const status of [429,401]){
    let turnix=0,cloudflare=0
    const s=await fixture(t,{callOptions:{stun:'stun:example.org:3478',turn:'',
      turnix:{token:'test-only',request:async()=>{turnix++;return new Response('private error',{status})}},
      cloudflare:{keyId:'id',token:'unused',request:async()=>{cloudflare++;return relayResponse('unused')}},
    }})
    const host=await open(s,{op:'create'})
    await host.take('joined')
    for(let i=0;i<2;i++){
      host.send(callOn)
      assert.deepEqual((await host.take('call-ready')).ice,[{urls:['stun:example.org:3478']}])
      host.send(callOff)
    }
    assert.equal(turnix,1)
    assert.equal(cloudflare,0)
  }
})

test('Cloudflare TURN issues private per-caller credentials and revokes on departure and room end',async t=>{
  const requests=[]
  const s=await fixture(t,cloudOptions(async (url,options)=>{
    requests.push({url,options})
    return url.endsWith('/revoke') ? new Response(null,{status:204}) : relayResponse('u+'+requests.length)
  }))
  const host=await open(s,{op:'create'})
  const {code}=await host.take('joined')
  const guest=await open(s,{op:'join',code})
  await guest.take('joined')
  assert.equal(requests.length,0)
  host.send(callOn)
  const a=await host.take('call-ready')
  guest.send(callOn)
  const b=await guest.take('call-ready')
  assert.equal(requests.length,2)
  const base='https://rtc.live.cloudflare.com/v1/turn/keys/test-key/credentials/'
  for(const {url,options} of requests){
    assert.equal(url,base+'generate-ice-servers')
    assert.equal(options.method,'POST')
    assert.equal(options.redirect,'error')
    assert.equal(options.headers.Authorization,'Bearer private-test-token')
    assert.deepEqual(JSON.parse(options.body),{ttl:43200})
  }
  assert.deepEqual(a.ice,[{urls:['stun:stun.example.org:3478']},{
    urls:['turn:turn.cloudflare.com:3478?transport=udp','turns:turn.cloudflare.com:443?transport=tcp'],
    username:'u+1',credential:'password-u+1',
  }])
  assert.equal(b.ice[1].username,'u+2')
  assert.doesNotMatch(JSON.stringify([a,b,host.messages,guest.messages]),/private-test-token|test-key|unexpected/)
  assert.doesNotMatch(JSON.stringify([host.messages,guest.messages]),/password-|credential/)
  guest.send(callOff)
  guest.send({op:'refresh'})
  await guest.take('state')
  host.send({op:'leave'})
  await guest.take('ended')
  assert.deepEqual(requests.slice(2).map(r=>r.url),[base+'u%2B2/revoke',base+'u%2B1/revoke'])
})

test('pending TURN joins cannot delay playback, overwrite a retry or reach a replaced socket',async t=>{
  const pending=[],revoked=[]
  const s=await fixture(t,cloudOptions(async url=>{
    if(url.endsWith('/revoke')){revoked.push(url.split('/').at(-2));return new Response(null,{status:204})}
    return new Promise(resolve=>pending.push(resolve))
  }))
  const host=await open(s,{op:'create'})
  const {code}=await host.take('joined')
  const guest=await open(s,{op:'join',code})
  const {token}=await guest.take('joined')
  guest.send(callOn)
  guest.send(callOn)
  guest.send({op:'refresh'})
  await guest.take('state')
  assert.equal(pending.length,1)
  assert.ok(!guest.messages.some(m=>m.op==='call-ready'||m.members?.some(p=>p.call)))
  host.send(clock)
  assert.equal((await guest.take('state')).media.id,33)
  guest.send(callOff)
  guest.send(callOn)
  guest.send({op:'refresh'})
  await guest.take('state')
  assert.equal(pending.length,2)
  pending[1](relayResponse('current'))
  const ready=await guest.take('call-ready')
  assert.equal(ready.ice[1].username,'current')
  pending[0](relayResponse('late'))
  guest.send(callOff)
  guest.send(callOn)
  guest.send({op:'refresh'})
  await guest.take('state')
  const replacement=await open(s,{op:'resume',code,token})
  await replacement.take('joined')
  pending[2](relayResponse('stale'))
  replacement.send({op:'refresh'})
  await replacement.take('state')
  assert.deepEqual(revoked.sort(),['current','late','stale'])
  for(const p of [host,guest,replacement]) assert.ok(!p.messages.some(m=>m.op==='call-ready'))
})

test('Cloudflare errors, bad responses and timeouts keep direct calls available',async t=>{
  for(const request of [
    async()=>new Response('private error',{status:403}),
    async()=>Response.json({iceServers:[{urls:['turn:elsewhere.invalid'],username:'a',credential:'b'}]}),
    async(_url,{signal})=>{await once(signal,'abort');throw signal.reason},
  ]){
    let hits=0
    const s=await fixture(t,cloudOptions((...args)=>{hits++;return request(...args)},{timeoutMs:25}))
    const host=await open(s,{op:'create'})
    await host.take('joined')
    for(let i=0;i<2;i++){
      host.send(callOn)
      assert.deepEqual((await host.take('call-ready')).ice,[{urls:['stun:stun.example.org:3478']}])
      host.send(callOff)
    }
    assert.equal(hits,1)
  }
})

test('excessive relay requests fall back to direct connections without blocking the room',async t=>{
  let issued=0
  const s=await fixture(t,cloudOptions(async url=>url.endsWith('/revoke') ?
    new Response(null,{status:204}) : relayResponse('user'+ ++issued)))
  const host=await open(s,{op:'create'})
  const {code}=await host.take('joined')
  const guest=await open(s,{op:'join',code})
  await guest.take('joined')
  for(let i=0;i<21;i++){
    const p=i%2 ? guest : host
    p.send(callOn)
    assert.equal((await p.take('call-ready')).ice.length,i<20?2:1)
    p.send(callOff)
  }
  assert.equal(issued,20)
  host.send(clock)
  assert.equal((await guest.take('state')).media.id,33)
})
