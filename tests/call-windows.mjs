import { expect } from '@playwright/test'

// WebView2 can prompt outside a hidden test window. Use deterministic
// MediaStreams here so the cross-client test never touches real hardware.
export async function syntheticDevices(page) {
  await page.evaluate(() => {
    window.calls = []
    window.devices = []
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config) {
        if (config.iceServers.length) throw Error('Expected test signalling only')
        super(config)
        window.calls.push(this)
      }
    }
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (constraints.audio) {
        const context = new AudioContext()
        const source = context.createOscillator()
        const sink = context.createMediaStreamDestination()
        source.connect(sink)
        source.start()
        await context.resume()
        window.devices.push({context,track:sink.stream.getAudioTracks()[0]})
        return sink.stream
      }
      const canvas = document.createElement('canvas')
      canvas.width = 256
      canvas.height = 192
      const draw = canvas.getContext('2d')
      const stream = canvas.captureStream(12)
      const timer = setInterval(() => {
        draw.fillStyle = '#396fef'
        draw.fillRect(0,0,256,192)
        draw.fillStyle = '#fff'
        draw.fillRect((performance.now() / 15) % 235,60,20,20)
      },90)
      window.devices.push({timer,track:stream.getVideoTracks()[0]})
      return stream
    }
  })
}

export async function checkCallPair(host,guest) {
  for(const p of [host,guest]) {
    await p.locator('[data-call="join"]').click()
    await p.locator('[data-call="with-mic"]').click()
    await p.locator('[data-call="camera"]').click()
  }
  for(const p of [host,guest]){
    await expect.poll(()=>p.evaluate(async()=>{
      const peer=window.calls.at(-1)
      if(peer?.connectionState!=='connected') return false
      const stats=await peer.getStats()
      return [...stats.values()].some(r=>r.type==='inbound-rtp' && r.kind==='audio' && r.totalAudioEnergy>0)
    }),{timeout:12000}).toBe(true)
    await expect(p.locator('.call-face.show')).toHaveCount(2)
  }
}

export async function checkCallEnded(page) {
  expect(await page.evaluate(async()=>{
    const devices=window.devices.splice(0)
    for(const item of devices) {
      if(item.timer) clearInterval(item.timer)
      if(item.context) await item.context.close()
    }
    return window.calls.at(-1).connectionState==='closed' && devices.length===2 && devices.every(item=>item.track.readyState==='ended')
  })).toBe(true)
}
