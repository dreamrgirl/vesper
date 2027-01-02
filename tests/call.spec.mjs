import { test, expect } from './browser.mjs'
import { service, connect, sources, tracks, pause } from './service.mjs'
import { back, button, create, leave, play } from './party-helpers.mjs'

// Exercise the real Chromium codecs, capture permissions and WebRTC stack,
// never the developer's physical microphone, camera, or a public STUN server.
test.use({launchOptions:{args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--mute-audio']}})
const ctl = (p,key) => p.locator('[data-call="'+key+'"]')
const film = p => p.locator('#player .picture video')
const faces = p => p.locator('.call-face.show')
const snapshot = async (p,key) => {
  if(process.env.VESPER_SCREENSHOTS) await p.screenshot({path:'.dev/call-'+key+'.png'})
}

function observe() {
  window.links = []
  window.captures = []
  const get=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
  navigator.mediaDevices.getUserMedia=async options=>{
    const stream=await get(options)
    window.captures.push(...stream.getTracks())
    return stream
  }
  window.RTCPeerConnection=class extends RTCPeerConnection{
    constructor(config) {
      if(config.iceServers.length) throw Error('Unexpected external server')
      super(config)
      window.links.push(this)
    }
  }
}

const micOn = p => p.evaluate(()=>window.captures.some(t=>t.kind==='audio' && t.readyState==='live' && t.enabled))
const connections = p => p.evaluate(()=>window.links.map(pc=>pc.connectionState))
const enter = async (p,s,code='') => {
  await connect(p,s)
  await p.addInitScript(observe)
  await p.goto(s.base+'/vesper/'+(code?'#party='+code:''))
  if (await p.evaluate(()=>navigator.maxTouchPoints>0)) await p.locator('#enter').tap()
  else await p.locator('#enter').click()
  await expect(p.locator('.feature .primary')).toBeAttached()
  if(code) await expect(p.locator('#party-members')).toContainText('(you)')
}

const joinCall = async (p,withMic=true) => {
  await ctl(p,'join').click()
  await ctl(p,withMic?'with-mic':'listen').click()
  await expect(ctl(p,'mic')).toBeVisible()
  if(withMic && await ctl(p,'mic').getAttribute('data-mode')==='open') await expect.poll(()=>micOn(p)).toBe(true)
}

async function stats(p) {
  return p.evaluate(async()=>{
    const records = []
    for(const pc of window.links) for(const report of (await pc.getStats()).values()){
      const {type,kind,bytesSent,bytesReceived,framesPerSecond,frameWidth,frameHeight,framesDecoded,totalAudioEnergy,packetsLost,packetsReceived,packetsSent,headerBytesSent,headerBytesReceived,timestamp} = report
      if(type==='inbound-rtp' || type==='outbound-rtp') records.push({type,kind,bytesSent,bytesReceived,framesPerSecond,frameWidth,frameHeight,framesDecoded,totalAudioEnergy,packetsLost,packetsReceived,packetsSent,headerBytesSent,headerBytesReceived,timestamp})
    }
    return records
  })
}
const energy = async p => (await stats(p)).find(r=>r.type==='inbound-rtp' && r.kind==='audio')?.totalAudioEnergy ?? 0

async function group(browser,options={}) {
  const server=await service({callOptions:{stun:'',turn:''}})
  server.config.resolve=()=>({streams:[sources[2]],captions:[]})
  const errors=[]
  const pages=[]
  const add=async (config={},code='')=>{
    const p=await browser.newPage({reducedMotion:'reduce',...config})
    p.on('pageerror',e=>errors.push(e.message))
    pages.push(p)
    await enter(p,server,code)
    return p
  }
  const host=await add(options)
  const code=await create(host)
  return {host,server,code,add,close:async()=>{
    await Promise.all(pages.map(p=>p.close()))
    await server.close()
    expect(errors).toEqual([])
  }}
}

test('live voice, camera, push-to-talk and active video survive home and player transitions',async({browser})=>{
  test.setTimeout(70000)
  const {host,code,add,close}=await group(browser,{reducedMotion:'no-preference'})
  try{
    const tablet=await add({isMobile:true,hasTouch:true,viewport:{width:1180,height:820}},code)
    const pair=[host,tablet]
    expect(await connections(host)).toEqual([])
    expect(await micOn(tablet)).toBe(false)
    await snapshot(host,'lobby')
    await joinCall(host)
    await joinCall(tablet)
    for(const p of pair) {
      await expect.poll(()=>connections(p),{timeout:14000}).toEqual(['connected'])
      expect(await micOn(p)).toBe(true)
      await expect(faces(p)).toHaveCount(0)
      await expect.poll(()=>energy(p),{timeout:6500}).toBeGreaterThan(0)
    }
    await ctl(host,'camera').click()
    await expect(faces(host)).toHaveCount(1)
    await expect(faces(tablet)).toHaveCount(1)
    await expect(host.locator('.call-face.local')).toHaveCount(1)
    await expect(tablet.locator('.call-face.local')).toHaveCount(0)
    await ctl(tablet,'camera').tap()
    for(const p of pair) await expect(faces(p)).toHaveCount(2)
    await snapshot(host,'lobby-live')
    await back(host)
    await tablet.locator('#party-return').tap()
    for(const p of pair) {
      await expect(p.locator('body > .call-dock .call-face.show')).toHaveCount(2)
      await p.evaluate(()=>window.originalPreview=document.querySelector('.call-face.local video'))
    }
    await snapshot(host,'home')
    await snapshot(tablet,'tablet')
    await play(host)
    for(const p of pair) {
      await expect.poll(()=>film(p).evaluate(v=>v.currentTime),{timeout:12000}).toBeGreaterThan(.25)
      await expect(ctl(p,'mic')).toHaveAttribute('data-mode','hold')
      expect(await micOn(p)).toBe(false)
      expect(await p.evaluate(()=>window.originalPreview===document.querySelector('#player .call-face.local video'))).toBe(true)
      await expect(faces(p)).toHaveCount(2)
      expect(await connections(p)).toEqual(['connected'])
    }
    await snapshot(tablet,'movie')
    await host.keyboard.down('v')
    await expect.poll(()=>micOn(host)).toBe(true)
    const before=await energy(tablet)
    await expect.poll(()=>energy(tablet)).toBeGreaterThan(before+.001)
    await host.keyboard.up('v')
    expect(await micOn(host)).toBe(false)
    const point=await ctl(tablet,'mic').boundingBox()
    const touch=await tablet.context().newCDPSession(tablet)
    const press=()=>touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:point.x+20,y:point.y+20}]})
    const lift=()=>touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    await press()
    await expect.poll(()=>micOn(tablet)).toBe(true)
    await lift()
    await expect.poll(()=>micOn(tablet)).toBe(false)
    await press()
    await touch.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]})
    await expect.poll(()=>micOn(tablet)).toBe(false)
    await ctl(tablet,'modes').tap()
    await snapshot(tablet,'mic-mode')
    await ctl(tablet,'open').tap()
    await expect.poll(()=>micOn(tablet)).toBe(true)
    await ctl(tablet,'mic').tap()
    expect(await micOn(tablet)).toBe(false)
    await ctl(tablet,'mic').tap()
    await expect.poll(()=>micOn(tablet)).toBe(true)
    await ctl(host,'modes').click()
    await ctl(host,'settings').click()
    await ctl(host,'light').click()
    await ctl(host,'left').click()
    await host.locator('.call-opacity input').fill('65')
    await snapshot(host,'settings')
    await ctl(host,'close').click()
    await expect(faces(host).first().locator('video')).toHaveCSS('opacity','0.65')
    await expect(host.locator('.call-dock')).toHaveAttribute('data-side','left')
    await expect.poll(()=>film(host).evaluate(v=>v.currentTime)).toBeGreaterThan(4)
    // A guest can browse with the call open while the host continues.
    if (await tablet.locator('#player').evaluate(el=>el.classList.contains('quiet'))) await tablet.touchscreen.tap(285,210)
    await button(tablet,'back').tap()
    await expect(ctl(tablet,'return')).toBeVisible()
    await expect(faces(tablet)).toHaveCount(2)
    await host.keyboard.press('5')
    await expect.poll(()=>film(host).evaluate(v=>v.currentTime)).toBeGreaterThan(17)
    await expect(tablet.locator('#player')).toBeHidden()
    await ctl(tablet,'return').tap()
    await expect.poll(()=>film(tablet).evaluate(v=>v.currentTime)).toBeGreaterThan(17)
    expect(await connections(tablet)).toEqual(['connected'])
    await host.keyboard.press('n')
    for (const p of pair) {
      await expect(p.locator('.now-playing')).toContainText('S1:E2')
      await expect.poll(()=>film(p).evaluate(v=>v.currentTime)).toBeGreaterThan(.25)
      await expect(faces(p)).toHaveCount(2)
      expect(await p.evaluate(()=>window.originalPreview===document.querySelector('#player .call-face.local video'))).toBe(true)
      await expect.poll(()=>faces(p).locator('video').evaluateAll(videos=>videos.every(v=>!v.paused))).toBe(true)
      expect(await connections(p)).toEqual(['connected'])
    }
    await host.mouse.move(200,150)
    await button(host,'back').click()
    for(const p of pair){
      await expect(p.locator('#player')).toBeHidden()
      await expect(faces(p)).toHaveCount(2)
      await expect(ctl(p,'mic')).toHaveAttribute('data-mode','open')
      expect(await connections(p)).toEqual(['connected'])
      expect(await p.evaluate(()=>window.originalPreview===document.querySelector('.call-face.local video'))).toBe(true)
    }
    expect(await micOn(host)).toBe(false)
    await ctl(tablet,'camera').tap()
    await expect(faces(host)).toHaveCount(1)
    await ctl(host,'camera').click()
    await expect(faces(tablet)).toHaveCount(0)
    await expect(faces(host)).toHaveCount(0)
    await ctl(host,'modes').click()
    await ctl(host,'leave').click()
    await expect.poll(()=>connections(tablet)).toEqual(['closed'])
    await expect(ctl(host,'join')).toBeVisible()
    await expect(tablet.locator('#party-entry')).toHaveAttribute('data-count','2')
    await leave(host)
    for(const p of pair) await expect.poll(()=>p.evaluate(()=>window.captures.every(t=>t.readyState==='ended'))).toBe(true)
  }finally{await close()}
})

test('phone call releases mic between presses, keeps receiving audio and offers real WebKit fullscreen',async({browser})=>{
  test.setTimeout(60000)
  const {host,code,add,close}=await group(browser)
  try {
    const phone=await add({isMobile:true,hasTouch:true,viewport:{width:390,height:715}},code)
    await phone.evaluate(()=>{
      Object.defineProperty(navigator,'audioSession',{value:{type:'auto'}})
      Object.defineProperty(document,'fullscreenEnabled',{value:false})
      Object.defineProperty(document,'webkitFullscreenEnabled',{value:false})
      HTMLVideoElement.prototype.webkitEnterFullscreen=function(){
        window.nativeTaps=(window.nativeTaps||0)+Number(navigator.userActivation.isActive)
        this.dispatchEvent(new Event('webkitbeginfullscreen'))
      }
    })
    const route=()=>phone.evaluate(()=>navigator.audioSession.type)
    const live=()=>phone.evaluate(()=>window.captures.filter(t=>t.readyState==='live').map(t=>t.kind))
    await joinCall(host)
    await back(phone)
    await back(host)
    await play(host)
    await expect.poll(()=>film(phone).evaluate(v=>v.currentTime)).toBeGreaterThan(.2)
    await joinCall(phone)
    await expect.poll(()=>connections(phone)).toEqual(['connected'])
    expect(await live()).toEqual([])
    expect(await route()).toBe('playback')
    // A quick release while Safari is asking for permission must not keep
    // a late microphone alive or leave playback in recording mode.
    await phone.evaluate(()=>{
      const get=navigator.mediaDevices.getUserMedia
      navigator.mediaDevices.getUserMedia=async options=>{
        navigator.mediaDevices.getUserMedia=get
        await new Promise(resolve=>window.grantMic=resolve)
        return get(options)
      }
    })
    await phone.keyboard.down('v')
    await expect(ctl(phone,'mic')).toHaveAccessibleName(/Waiting/)
    await phone.keyboard.up('v')
    await phone.evaluate(()=>window.grantMic())
    await expect.poll(()=>phone.evaluate(()=>window.captures.map(t=>t.readyState))).toEqual(['ended'])
    expect(await route()).toBe('playback')
    await ctl(phone,'camera').tap()
    await expect(faces(host)).toHaveCount(1)
    await ctl(host,'modes').click()
    await ctl(host,'open').click()
    await expect.poll(()=>energy(phone)).toBeGreaterThan(0)
    for (let i=0;i<2;i++) {
      const before=await energy(host)
      await phone.keyboard.down('v')
      await expect.poll(()=>micOn(phone)).toBe(true)
      expect(await route()).toBe('play-and-record')
      await expect.poll(()=>energy(host)).toBeGreaterThan(before+.001)
      await phone.keyboard.up('v')
      expect(await live()).toEqual(['video'])
      expect(await route()).toBe('playback')
    }
    await ctl(phone,'modes').tap()
    await ctl(phone,'open').tap()
    await expect.poll(()=>micOn(phone)).toBe(true)
    await ctl(phone,'mic').tap()
    expect(await live()).toEqual(['video'])
    expect(await route()).toBe('playback')
    const received=await energy(phone)
    await expect.poll(()=>energy(phone)).toBeGreaterThan(received+.001)
    if (await phone.locator('#player').evaluate(el=>el.classList.contains('quiet'))) await phone.touchscreen.tap(95,215)
    await button(phone,'full').tap()
    await expect(phone.locator('#options')).toContainText('Add to Home Screen')
    await expect(phone.locator('#player')).not.toHaveClass(/sideways/)
    await button(phone,'video-full').tap()
    expect(await phone.evaluate(()=>window.nativeTaps)).toBe(1)
    await expect(button(phone,'full')).toHaveAccessibleName(/Exit full screen/)
    await film(phone).dispatchEvent('webkitendfullscreen')
    await expect(faces(phone)).toHaveCount(1)
    await expect(button(phone,'full')).toHaveAccessibleName(/^Full screen/)
    await phone.evaluate(()=>Object.defineProperty(navigator,'standalone',{value:true}))
    await button(phone,'full').tap()
    await expect(phone.locator('#player')).toHaveClass(/sideways/)
    await expect(ctl(phone,'mic')).toBeVisible()
    expect(await phone.evaluate(()=>window.nativeTaps)).toBe(1)
    await button(phone,'full').tap()
    await ctl(phone,'modes').tap()
    await ctl(phone,'leave').tap()
    expect(await live()).toEqual([])
    expect(await route()).toBe('auto')
    expect(await film(phone).evaluate(v=>v.paused)).toBe(false)
  } finally { await close() }
})

test('steady audio is opt-in, sends silence on mute and keeps a single capture across presses',async({browser})=>{
  test.setTimeout(55000)
  const {host,code,add,close}=await group(browser)
  try {
    const phone=await add({isMobile:true,hasTouch:true,viewport:{width:390,height:844}},code)
    await phone.evaluate(()=>{
      window.routes=['auto']
      Object.defineProperty(navigator,'audioSession',{value:{
        get type(){return window.routes.at(-1)},
        set type(v){window.routes.push(v)},
      }})
    })
    await joinCall(host,false)
    await joinCall(phone,false)
    await back(host)
    await back(phone)
    await play(host)
    await expect.poll(()=>film(phone).evaluate(v=>v.currentTime)).toBeGreaterThan(.2)
    const captures=()=>phone.evaluate(()=>window.captures.map(t=>[t.readyState,t.enabled]))
    const routes=()=>phone.evaluate(()=>window.routes)
    const steady=ctl(phone,'steady')
    await ctl(phone,'modes').tap()
    await expect(steady).toHaveAttribute('aria-pressed','false')
    await steady.tap()
    await expect(steady).toHaveAttribute('aria-pressed','true')
    await ctl(phone,'close').tap()
    expect(await captures()).toEqual([])
    const volume=await film(phone).evaluate(v=>v.volume)
    for(let i=0;i<2;i++){
      const before=await energy(host)
      await phone.keyboard.down('v')
      await expect.poll(()=>energy(host)).toBeGreaterThan(before+.001)
      await phone.keyboard.up('v')
      expect(await captures()).toEqual([['live',false]])
      expect(await routes()).toEqual(['auto','playback','play-and-record'])
    }
    await pause(400)
    const muted=await energy(host)
    await pause(400)
    expect((await energy(host))-muted).toBeLessThan(.0001)
    await ctl(phone,'modes').tap()
    await ctl(phone,'open').tap()
    await expect.poll(()=>micOn(phone)).toBe(true)
    await ctl(phone,'mic').tap()
    expect(await captures()).toEqual([['live',false]])
    expect(await routes()).toEqual(['auto','playback','play-and-record'])
    expect(await film(phone).evaluate(v=>v.volume)).toBe(volume)
    await ctl(phone,'modes').tap()
    await steady.tap()
    expect(await routes()).toEqual(['auto','playback','play-and-record','playback'])
    expect(await captures()).toEqual([['ended',false]])
    await steady.tap()
    await ctl(phone,'leave').tap()
    expect((await routes()).at(-1)).toBe('auto')
    await ctl(phone,'join').tap()
    await ctl(phone,'with-mic').tap()
    await ctl(phone,'modes').tap()
    await expect(steady).toHaveAttribute('aria-pressed','false')
  } finally {await close()}
})

test('pin above movie uses only letterbox space and follows the local screen and episode',async({browser})=>{
  test.setTimeout(60000)
  const {host,code,server,add,close}=await group(browser,{viewport:{width:1920,height:1080}})
  try {
    server.config.resolve=()=>({streams:[sources[2]],captions:tracks})
    const tablet=await add({isMobile:true,hasTouch:true,viewport:{width:1180,height:820},reducedMotion:'no-preference'},code)
    const row=p=>p.locator('.player-stage > .call-cameras')
    const check=async(p,count,side='')=>{
      await expect(row(p).locator('.call-face.show')).toHaveCount(count)
      await expect.poll(()=>film(p).evaluate((v,edge)=>{
        const r=v.getBoundingClientRect(), css=getComputedStyle(v)
        const scale=Math.min(innerWidth/v.videoWidth,innerHeight/v.videoHeight)
        const height=v.videoHeight*scale,width=v.videoWidth*scale
        const [px,py]=css.objectPosition.split(' ').map(parseFloat)
        const x=(r.width-width)*px/100,y=(r.height-height)*py/100
        const tiles=[...document.querySelectorAll('.call-face')].map(el=>el.getBoundingClientRect())
        return css.objectFit==='contain' && r.width===innerWidth && r.height===innerHeight &&
          y>=-.1 && y+height<=innerHeight+.1 && x>=-.1 && x+width<=innerWidth+.1 &&
          tiles.every(t=>t.top>=0 && t.bottom<=innerHeight && t.width>t.height && t.left>=0 && t.right<=innerWidth &&
            (edge ? t.left===tiles[0].left && (edge==='left' ? t.right<=x+.1 : t.left>=x+width-.1) :
              t.bottom<=y+.1 && t.top===tiles[0].top))
      },side)).toBe(true)
    }
    await joinCall(host,false)
    await joinCall(tablet,false)
    for (const p of [host,tablet]) await ctl(p,'camera').click()
    for (const p of [host,tablet]) {
      await expect(faces(p)).toHaveCount(2)
      await back(p)
      await p.evaluate(()=>window.originalPreview=document.querySelector('.call-face.local video'))
    }
    await play(host)
    for (const p of [host,tablet]) await expect.poll(()=>film(p).evaluate(v=>v.currentTime)).toBeGreaterThan(.2)
    await ctl(tablet,'modes').tap()
    await expect(ctl(tablet,'pin')).toHaveAccessibleName('Pin above movie')
    await ctl(tablet,'pin').tap()
    await check(tablet,2)
    expect(await tablet.evaluate(()=>window.originalPreview===document.querySelector('.call-face.local video'))).toBe(true)
    await expect(tablet.locator('.captions')).toContainText('first time')
    await snapshot(tablet,'pin-tablet')
    await expect(row(host)).toHaveCount(0)
    await ctl(host,'modes').click()
    await expect(ctl(host,'pin')).toBeDisabled()
    await ctl(host,'close').click()
    await tablet.setViewportSize({width:844,height:390})
    await check(tablet,2,'right')
    await snapshot(tablet,'pin-side')
    const wide=await faces(tablet).first().boundingBox()
    const notch=await tablet.addStyleTag({content:'#player .call-dock { --safe-left:47px; --safe-right:47px; --safe-bottom:21px }'})
    await tablet.setViewportSize({width:845,height:390})
    await check(tablet,2,'right')
    await expect.poll(()=>faces(tablet).first().evaluate(el=>innerWidth-el.getBoundingClientRect().right)).toBeGreaterThanOrEqual(47)
    await notch.evaluate(el=>el.remove())
    await tablet.setViewportSize({width:740,height:360})
    await check(tablet,2,'right')
    expect((await faces(tablet).first().boundingBox()).width).toBeLessThan(wide.width)
    await ctl(tablet,'modes').tap()
    await ctl(tablet,'settings').tap()
    await ctl(tablet,'left').tap()
    await ctl(tablet,'close').tap()
    await check(tablet,2,'left')
    await ctl(tablet,'modes').tap()
    await ctl(tablet,'pin').tap()
    await expect(film(tablet)).toHaveCSS('object-position','50% 50%')
    await ctl(tablet,'modes').tap()
    await expect(ctl(tablet,'pin')).toHaveAccessibleName('Pin beside movie')
    await ctl(tablet,'pin').tap()
    await check(tablet,2,'left')
    await ctl(tablet,'modes').tap()
    await ctl(tablet,'settings').tap()
    await ctl(tablet,'right').tap()
    await ctl(tablet,'close').tap()
    await check(tablet,2,'right')
    await tablet.setViewportSize({width:640,height:360})
    await expect(tablet.locator('.call-dock .call-face')).toHaveCount(2)
    await expect(film(tablet)).toHaveCSS('object-position','50% 50%')
    await tablet.setViewportSize({width:390,height:844})
    await check(tablet,2)
    await snapshot(tablet,'pin-phone')
    await ctl(tablet,'modes').tap()
    await ctl(tablet,'tuck').tap()
    await expect(row(tablet)).toHaveCount(0)
    await ctl(tablet,'expand').tap()
    await check(tablet,2)
    await ctl(tablet,'camera').tap()
    await check(tablet,1)
    await ctl(host,'camera').click()
    await expect(row(tablet)).toHaveCount(0)
    await ctl(host,'camera').click()
    await check(tablet,1)
    server.config.resolve=()=>({streams:[{...sources[2],height:800,play_url:sources[3].play_url}],captions:tracks})
    await host.keyboard.press('n')
    await expect.poll(()=>film(host).evaluate(v=>v.videoHeight)).toBe(800)
    await check(tablet,1)
    await tablet.setViewportSize({width:960,height:540})
    await check(tablet,1)
    if (await tablet.locator('#player').evaluate(el=>el.classList.contains('quiet'))) await tablet.touchscreen.tap(145,210)
    await button(tablet,'full').tap()
    await button(tablet,'fit').tap()
    await expect(row(tablet)).toHaveCount(0)
    await expect(film(tablet)).toHaveCSS('object-fit','cover')
    await button(tablet,'fit').tap()
    await check(tablet,1)
    await button(tablet,'full').tap()
    await ctl(host,'modes').click()
    await ctl(host,'pin').click()
    await check(host,1)
    await expect(film(host)).toHaveCSS('object-position','50% 50%')
    await snapshot(host,'pin-pc')
    await ctl(host,'modes').click()
    await expect(ctl(host,'pin')).toHaveAccessibleName('Unpin cameras')
    await ctl(host,'pin').click()
    await expect(host.locator('.call-dock .call-face')).toHaveCount(1)
    await check(tablet,1)
    expect(await connections(tablet)).toEqual(['connected'])
    expect(await film(tablet).evaluate(v=>v.paused)).toBe(false)
    expect(await tablet.evaluate(()=>window.captures.length)).toBe(1)
    await host.mouse.move(110,125)
    await button(host,'back').click()
    await expect(tablet.locator('body > .call-dock .call-face')).toHaveCount(1)
  } finally {await close()}
})

test('touch call controls fit phones and tablets, release off-target and protect playback',async({browser})=>{
  test.setTimeout(70000)
  const {host,code,add,close}=await group(browser)
  try {
    const phone=await add({isMobile:true,hasTouch:true,viewport:{width:390,height:844}},code)
    await joinCall(host)
    await ctl(phone,'join').tap()
    await ctl(phone,'with-mic').tap()
    await expect.poll(()=>connections(phone)).toEqual(['connected'])
    await ctl(host,'camera').click()
    await ctl(phone,'camera').tap()
    await expect(faces(phone)).toHaveCount(2)
    await snapshot(phone,'phone-lobby')
    await phone.locator('#party-return').tap()
    await back(host)
    await snapshot(phone,'phone-home')
    await play(host)
    const check = async () => {
      const bounds=await phone.locator('.call-dock .call-controls, .call-face.show').evaluateAll(nodes=>nodes.filter(n=>n.getClientRects().length).map(n=>{
        const r=n.getBoundingClientRect()
        return [r.left>=0,r.right<=innerWidth+.1,r.top>=0,r.bottom<=innerHeight+.1]
      }))
      expect(bounds.flat().every(Boolean)).toBe(true)
    }
    await expect.poll(()=>film(phone).evaluate(v=>v.currentTime)).toBeGreaterThan(.25)
    const session=await phone.context().newCDPSession(phone)
    for(const [width,height] of [[390,844],[844,390],[320,568],[568,320],[820,1180],[1180,820]]){
      await phone.setViewportSize({width,height})
      await check()
      await snapshot(phone,'phone-'+width)
      await ctl(phone,'modes').tap()
      await ctl(phone,'settings').tap()
      await snapshot(phone,'phone-'+width+'-menu')
      await ctl(phone,'close').tap()
      await ctl(phone,'modes').tap()
      await expect(ctl(phone,'hold')).toHaveAttribute('aria-pressed','true')
      await ctl(phone,'close').tap()
    }
    await expect(phone.locator('#player')).toHaveClass(/quiet/)
    const at=await ctl(phone,'mic').boundingBox()
    await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:at.x+20,y:at.y+20}]})
    await expect.poll(()=>micOn(phone)).toBe(true)
    await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:at.x-100,y:at.y+20}]})
    await expect.poll(()=>micOn(phone)).toBe(false)
    await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    expect(await film(phone).evaluate(v=>v.paused)).toBe(false)
    await phone.touchscreen.tap(230,280)
    await button(phone,'full').tap()
    await expect.poll(()=>phone.evaluate(()=>!!document.fullscreenElement)).toBe(true)
    await expect(faces(phone)).toHaveCount(2)
    await expect(ctl(phone,'mic')).toBeVisible()
    await button(phone,'full').tap()
    await expect.poll(()=>phone.evaluate(()=>!!document.fullscreenElement)).toBe(false)
    await phone.keyboard.down('v')
    await expect.poll(()=>micOn(phone)).toBe(true)
    await phone.evaluate(()=>window.dispatchEvent(new Event('blur')))
    expect(await micOn(phone)).toBe(false)
    await phone.keyboard.up('v')
    await expect.poll(()=>connections(phone)).toEqual(['connected'])
  } finally { await close() }
})

test('listen only, denied permissions and a late permission grant never open a mic unexpectedly',async({browser})=>{
  const {host,code,add,close}=await group(browser)
  try {
    const guest=await add({},code)
    await joinCall(host)
    await joinCall(guest,false)
    await expect.poll(()=>energy(guest)).toBeGreaterThan(0)
    expect(await guest.evaluate(()=>window.captures.length)).toBe(0)
    await guest.evaluate(()=>{
      const get=navigator.mediaDevices.getUserMedia
      navigator.mediaDevices.getUserMedia=async c=>{
        if(c.video) throw new DOMException('denied','NotAllowedError')
        await new Promise(resolve=>window.allow=resolve)
        return get(c)
      }
    })
    await ctl(guest,'camera').click()
    await expect(guest.locator('.call-alert')).toContainText('Camera blocked')
    await expect(faces(host)).toHaveCount(0)
    await ctl(guest,'dismiss').click()
    await ctl(guest,'mic').click()
    await expect(ctl(guest,'mic')).toHaveAccessibleName(/Waiting/)
    await ctl(guest,'modes').click()
    await ctl(guest,'leave').click()
    await guest.evaluate(()=>window.allow())
    await expect.poll(()=>guest.evaluate(()=>window.captures.map(t=>t.readyState))).toEqual(['ended'])
    await expect.poll(()=>connections(host)).toEqual(['closed'])
    expect(await micOn(guest)).toBe(false)
    await expect(ctl(guest,'join')).toBeVisible()
    await expect(guest.locator('#party-count')).toContainText('2 of')
  } finally { await close() }
})

test('the two call buttons move, fade, tuck and restore by mouse or touch without changing devices',async({browser})=>{
  test.setTimeout(50000)
  const {host,code,add,close}=await group(browser)
  try {
    const phone=await add({isMobile:true,hasTouch:true,viewport:{width:390,height:844}},code)
    await joinCall(host,false)
    await joinCall(phone,false)
    await back(host)
    await phone.locator('#party-return').tap()
    await expect.poll(()=>connections(host)).toEqual(['connected'])
    const dock=p=>p.locator('.call-dock')
    const touch=await phone.context().newCDPSession(phone)
    const drag=async(p,target,x,y)=>{
      const r=await target.boundingBox()
      const start={x:r.x+r.width/2,y:r.y+r.height/2}
      if(p===host){
        await p.mouse.move(start.x,start.y)
        await p.mouse.down()
        await p.mouse.move(x,y,{steps:7})
        await p.mouse.up()
      }else{
        await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[start]})
        await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y}]})
        await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      }
    }
    const inside=async p=>dock(p).evaluate(n=>{
      const r=n.getBoundingClientRect()
      return r.left>=0 && r.top>=0 && r.right<=innerWidth+.5 && r.bottom<=innerHeight+.5
    })
    for(const p of [host,phone]){
      await expect(p.locator('.call-bar button:visible')).toHaveCount(3)
      await expect(p.locator('.call-bar')).toHaveText('')
      await drag(p,ctl(p,'camera'),154,380)
      await expect(dock(p)).toHaveClass(/placed/)
      await expect.poll(()=>inside(p)).toBe(true)
      expect(Math.abs((await ctl(p,'camera').boundingBox()).x-132)).toBeLessThan(5)
      expect(await p.evaluate(()=>window.captures.length)).toBe(0)
      await drag(p,ctl(p,'camera'),3,245)
      await expect(ctl(p,'expand')).toBeVisible()
      await expect(ctl(p,'camera')).toBeHidden()
      await expect(ctl(p,'mic')).toBeHidden()
      expect(await p.evaluate(()=>window.captures.length)).toBe(0)
      await snapshot(p,p===host?'desktop-tucked':'phone-tucked')
    }
    await host.mouse.move(330,280)
    await host.waitForTimeout(420)
    // Hover immediately replaces the edge target, before hover() can
    // re-check its hit target. Move the real pointer through its centre.
    const tab=await ctl(host,'expand').boundingBox()
    await host.mouse.move(tab.x+tab.width/2,tab.y+tab.height/2)
    await ctl(phone,'expand').tap()
    for(const p of [host,phone]){
      await expect(ctl(p,'mic')).toBeVisible()
      await expect(ctl(p,'expand')).toBeHidden()
      await expect.poll(()=>inside(p)).toBe(true)
      expect(await p.evaluate(()=>window.captures.length)).toBe(0)
    }
    await ctl(phone,'camera').tap()
    await expect(faces(phone)).toHaveCount(1)
    await drag(phone,faces(phone),205,689)
    await expect.poll(()=>inside(phone)).toBe(true)
    await phone.setViewportSize({width:844,height:390})
    await expect.poll(()=>inside(phone)).toBe(true)
    await expect(faces(phone)).toHaveCount(1)
    await play(host)
    for(const p of [host,phone]){
      await expect(ctl(p,'mic')).toHaveAttribute('data-mode','hold')
      await expect.poll(()=>inside(p)).toBe(true)
    }
    await ctl(phone,'modes').tap()
    await expect(ctl(phone,'tuck')).toBeVisible()
    await ctl(phone,'tuck').tap()
    await expect(ctl(phone,'expand')).toBeVisible()
    await expect(faces(host)).toHaveCount(1)
    await ctl(phone,'expand').tap()
    await expect(ctl(phone,'mic')).toBeVisible()
    await drag(phone,ctl(phone,'camera'),843,178)
    await expect(dock(phone)).toHaveAttribute('data-tucked','right')
    await ctl(phone,'expand').tap()
    await expect(ctl(phone,'mic')).toBeVisible()
    await expect(faces(phone)).toHaveCount(1)
    await expect(dock(host)).toHaveClass(/faded/,{timeout:13000})
    await expect.poll(()=>host.locator('.call-controls').evaluate(el=>Number(getComputedStyle(el).opacity))).toBeLessThan(.6)
    await ctl(host,'mic').hover()
    await expect(dock(host)).not.toHaveClass(/faded/)
    await expect(host.locator('.call-controls')).toHaveCSS('opacity','1')
    await expect.poll(()=>connections(phone)).toEqual(['connected'])
  } finally { await close() }
})

test('a phone with fullscreen blocked can drag and tuck the call in the rotated player',async({browser})=>{
  const {host,code,add,close}=await group(browser)
  try {
    const phone=await add({isMobile:true,hasTouch:true,viewport:{width:390,height:844}},code)
    await phone.evaluate(()=>{
      Element.prototype.requestFullscreen=()=>Promise.reject(new Error('Fullscreen disallowed'))
    })
    await joinCall(phone,false)
    await phone.locator('#party-return').tap()
    await back(host)
    await play(host)
    await expect.poll(()=>film(phone).evaluate(v=>v.currentTime)).toBeGreaterThan(.25)
    await button(phone,'full').tap()
    await expect(phone.locator('#player')).toHaveClass(/sideways/)
    const dock=phone.locator('.call-dock')
    const input=await phone.context().newCDPSession(phone)
    const camera=ctl(phone,'camera')
    const drag=async(x,y)=>{
      const r=await camera.boundingBox()
      const start={x:r.x+r.width/2,y:r.y+r.height/2}
      await input.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[start]})
      await input.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y}]})
      await input.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    }
    const inside=locator=>locator.evaluate(el=>{
      const r=el.getBoundingClientRect()
      return r.left>=-.5 && r.top>=-.5 && r.bottom<=innerHeight+.5 && r.right<=innerWidth+.5
    })
    await drag(205,345)
    await expect.poll(()=>camera.evaluate(el=>{
      const r=el.getBoundingClientRect()
      return Math.hypot(r.x+r.width/2-205,r.y+r.height/2-345)
    })).toBeLessThan(4)
    await ctl(phone,'modes').tap()
    await expect(ctl(phone,'tuck')).toBeVisible()
    expect(await inside(phone.locator('.call-panel'))).toBe(true)
    await snapshot(phone,'rotated-menu')
    await ctl(phone,'close').tap()
    for(const [y,side] of [[3,'left'],[842,'right']]){
      await drag(206,y)
      await expect(dock).toHaveAttribute('data-tucked',side)
      await ctl(phone,'expand').tap()
      await expect(camera).toBeVisible()
      expect(await inside(dock)).toBe(true)
    }
    await phone.setViewportSize({width:844,height:390})
    await expect(phone.locator('#player')).not.toHaveClass(/sideways/)
    await expect.poll(()=>inside(dock)).toBe(true)
    await phone.setViewportSize({width:390,height:844})
    await expect(phone.locator('#player')).toHaveClass(/sideways/)
    await expect.poll(()=>inside(dock)).toBe(true)
    expect(await phone.evaluate(()=>window.captures.length)).toBe(0)
    expect(await film(phone).evaluate(v=>v.paused)).toBe(false)
  } finally {await close()}
})

test('three callers, an observer, a socket reconnect and a reload keep permission boundaries',async({browser})=>{
  test.setTimeout(60000)
  const {host,code,server,add,close}=await group(browser)
  try{
    const guest=await add({},code)
    const friend=await add({},code)
    const observer=await add({},code)
    const connected=p=>p.evaluate(()=>window.links.filter(pc=>pc.connectionState==='connected').length)
    await Promise.all([joinCall(host),joinCall(guest),joinCall(friend,false)])
    for(const p of [host,guest,friend]) await expect.poll(()=>connected(p),{timeout:12000}).toBe(2)
    await ctl(guest,'camera').click()
    await expect(faces(host)).toHaveCount(1)
    await expect(faces(friend)).toHaveCount(1)
    await expect(faces(observer)).toHaveCount(0)
    expect(await connections(observer)).toEqual([])
    await back(host)
    await host.locator('.feature [data-action="info"]').first().click({timeout:3000})
    await expect(host.locator('#details .call-face.show')).toHaveCount(1)
    await host.keyboard.press('Escape')
    await expect(host.locator('body > .call-dock .call-face.show')).toHaveCount(1)
    const socket=[...server.parties.clients].find(ws=>ws.seat.member.id===1)
    socket.terminate()
    await expect.poll(()=>connected(guest),{timeout:12000}).toBe(2)
    await expect.poll(()=>connections(guest).then(list=>list.filter(s=>s==='closed').length)).toBe(2)
    await expect(faces(host)).toHaveCount(1)
    expect(await guest.evaluate(()=>window.captures.length)).toBe(2)
    expect(await micOn(guest)).toBe(true)
    await guest.reload()
    await guest.locator('#enter').click()
    await expect(ctl(guest,'join')).toBeVisible()
    await expect.poll(()=>connected(host)).toBe(1)
    await expect(faces(host)).toHaveCount(0)
    expect(await guest.evaluate(()=>window.captures.length)).toBe(0)
    expect(await connections(guest)).toEqual([])
    await expect.poll(()=>energy(friend)).toBeGreaterThan(0)
    await leave(host)
    await expect.poll(()=>connected(friend)).toBe(0)
    await expect.poll(()=>server.parties.stats().rooms).toBe(0)
  }finally{await close()}
})

test('a phone requiring larger camera capture still sends a small video and exposes no mic',async({browser})=>{
  const {host,code,add,close}=await group(browser)
  try {
    const phone=await add({isMobile:true,hasTouch:true,viewport:{width:390,height:844}},code)
    await joinCall(host,false)
    await joinCall(phone,false)
    await phone.evaluate(()=>{
      const get=navigator.mediaDevices.getUserMedia
      navigator.mediaDevices.getUserMedia=async c=>{
        if (c.video.width?.max) throw new DOMException('Unsupported capture size','OverconstrainedError')
        return get({video:{width:{exact:640},height:{exact:480}},audio:false})
      }
    })
    await ctl(phone,'camera').tap()
    await expect(faces(host)).toHaveCount(1)
    await expect.poll(()=>stats(phone).then(rows=>rows.find(r=>r.kind==='video' && r.type==='outbound-rtp')?.frameWidth)).toBe(320)
    await expect(host.locator('#party-members [aria-label="In call with camera on"]')).toHaveCount(1)
    expect(await phone.evaluate(()=>window.captures.map(t=>t.kind))).toEqual(['video'])
    await ctl(phone,'camera').tap()
    await expect(faces(host)).toHaveCount(0)
    expect(await phone.evaluate(()=>window.captures[0].readyState)).toBe('ended')
  }finally{await close()}
})

if(process.env.VESPER_CALL_BENCH) test('benchmark live media and the same Full HD segment in three call states',async({browser})=>{
  test.setTimeout(125000)
  const {host,code,add,close}=await group(browser,{reducedMotion:'no-preference'})
  try{
    const guest=await add({isMobile:true,hasTouch:true,viewport:{width:1180,height:820},reducedMotion:'no-preference'},code)
    const pages=[host,guest]
    await back(host)
    await play(host)
    const quality=p=>film(p).evaluate(v=>{
      const q=v.getVideoPlaybackQuality()
      return {frames:q.totalVideoFrames,dropped:q.droppedVideoFrames,t:v.currentTime,waiting:window.waiting||0}
    })
    for(const p of pages){
      await expect.poll(()=>film(p).evaluate(v=>v.currentTime)).toBeGreaterThan(.3)
      await film(p).evaluate(v=>{window.waiting=0;v.addEventListener('waiting',()=>window.waiting++)})
      expect(await film(p).evaluate(v=>[v.videoWidth,v.videoHeight])).toEqual([1920,1080])
    }
    for(const phase of ['movie','voice','video']){
      if(phase==='voice'){
        for(const p of pages) {
          if(await p.locator('#player').evaluate(el=>el.classList.contains('quiet'))){
            if(p===host) await p.mouse.move(138,125)
            else await p.touchscreen.tap(250,180)
          }
          await joinCall(p)
          await ctl(p,'modes').click()
          await ctl(p,'open').click()
        }
        for(const p of pages) await expect.poll(()=>energy(p)).toBeGreaterThan(.0001)
      }
      if(phase==='video'){
        for(const p of pages) await ctl(p,'camera').click()
        for(const p of pages) await expect(faces(p)).toHaveCount(2)
      }
      await host.keyboard.press('1')
      for(const p of pages) await expect.poll(()=>film(p).evaluate(v=>v.currentTime>3 && v.currentTime<6 && !v.seeking)).toBe(true)
      await pause(2300)
      const start=await stats(host)
      const before=await Promise.all(pages.map(quality))
      await pause(12000)
      const after=await Promise.all(pages.map(quality))
      const end=await stats(host)
      for(const [i,q] of after.entries()){
        const b=before[i]
        console.log('Movie test',phase,i===0?'PC':'tablet',JSON.stringify({frames:q.frames-b.frames,dropped:q.dropped-b.dropped,waiting:q.waiting-b.waiting,advanced:+(q.t-b.t).toFixed(2)}))
        expect(q.t-b.t).toBeGreaterThan(11)
      }
      for(const r of end) {
        const first=start.find(s=>s.type===r.type && s.kind===r.kind)
        if(!first) continue
        const bytes=row=>(row.bytesSent||row.bytesReceived||0)+(row.headerBytesSent||row.headerBytesReceived||0)
        console.log('RTP',phase,r.type,r.kind,Math.round(8*(bytes(r)-bytes(first))/(r.timestamp-first.timestamp)),'kbps',r.framesPerSecond||'',r.frameWidth||'',r.frameHeight||'')
      }
    }
  }finally{await close()}
})
