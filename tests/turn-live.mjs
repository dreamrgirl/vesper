// Manual deployment check. Neither the browser nor this script needs the TURN
// key. Allocate a relay without opening cameras, microphones or a movie.
import { chromium } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { WebSocket } from 'ws'

export async function checkTurn(url, page) {
  const socket=new WebSocket(url,{origin:'https://dreamrgirl.github.io',handshakeTimeout:75000})
  try {
    const iceServers=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Timed out joining the test call')),85000)
      socket.on('open',()=>socket.send(JSON.stringify({op:'create',shared:true})))
      socket.on('error',()=>{clearTimeout(timer);reject(Error('Party server unreachable'))})
      socket.on('close',()=>{clearTimeout(timer);reject(Error('Party server closed the socket'))})
      socket.on('message',data=>{
        const message=JSON.parse(data)
        if(message.op==='joined' && message.calls) socket.send(JSON.stringify({op:'call',active:true}))
        else if(message.op==='joined'||message.op==='error') {
          clearTimeout(timer)
          reject(Error('Party server did not accept the call'))
        } else if(message.op==='call-ready') {
          clearTimeout(timer)
          resolve(message.ice.filter(s=>s.urls.some(u=>/^turns?:(?:turn\.cloudflare\.com|[a-z0-9-]+\.turnix\.io):/.test(u))))
        }
      })
    })
    if(!iceServers.length) throw Error('No managed TURN credentials received. Check Render settings and logs.')
    const allocated=await page.evaluate(async iceServers=>{
      const pc=new RTCPeerConnection({iceServers,iceTransportPolicy:'relay'})
      let timer
      try {
        pc.createDataChannel('test')
        const result=new Promise(resolve=>{
          timer=setTimeout(()=>resolve(false),15000)
          pc.onicecandidate=({candidate})=>{
            if(!candidate) resolve(false)
            else if(candidate.type==='relay') resolve(true)
          }
        })
        await pc.setLocalDescription(await pc.createOffer())
        return await result
      } finally { clearTimeout(timer);pc.close() }
    },iceServers)
    if(!allocated) throw Error('Credentials received but Chrome could not allocate a relay on this network.')
    return iceServers[0].urls[0].includes('.turnix.io:') ? 'Turnix' : 'Cloudflare'
  } finally {
    if(socket.readyState===WebSocket.OPEN) socket.send(JSON.stringify({op:'leave'}))
    socket.close()
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const browser=await chromium.launch({channel:process.env.BROWSER || 'chrome'})
  try {
    const provider=await checkTurn('wss://vesper-api-mpyv.onrender.com/api/party',await browser.newPage())
    console.log('PASS. Chrome allocated a '+provider+' relay via the deployed Vesper backend.')
  } finally { await browser.close() }
}
