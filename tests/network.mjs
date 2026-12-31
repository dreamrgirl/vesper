// Optional browser benchmark. Only local test patterns are served.
// Run node tests/network.mjs [previous-Vesper.html | --adaptive | --lighter | --same-size] after npm run build.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync,mkdirSync,readFileSync,writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'
import { service,connect,sources } from './service.mjs'

const dir=resolve('.dev/media')
mkdirSync(dir,{recursive:true})
const file=name=>resolve(dir,name)
if (!existsSync(file('link-master.m3u8')) || !existsSync(file('link0_012.ts'))) {
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y',
    '-f','lavfi','-i','testsrc2=size=1920x1080:rate=24:duration=26',
    '-f','lavfi','-i','anoisesrc=d=26:c=pink:r=44100:a=0.003:seed=55',
    '-map','0:v','-map','0:v','-map','1:a','-map','1:a','-filter:v:1','scale=640:360',
    '-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-threads','3','-g','48','-keyint_min','48',
    '-sc_threshold','0','-x264-params','nal-hrd=cbr:force-cfr=1',
    ...['3800k','650k'].flatMap((rate,i)=>['-b','-minrate','-maxrate','-bufsize'].flatMap(key=>[key+':v:'+i,rate])),
    '-c:a','aac','-b:a','80k','-f','hls','-var_stream_map','v:0,a:0 v:1,a:1','-hls_time','2',
    '-hls_playlist_type','vod','-master_pl_name','link-master.m3u8','-hls_segment_filename','link%v_%03d.ts','link%v.m3u8'
  ],{cwd:dir,stdio:'inherit'})
}
const manifest=readFileSync(file('link-master.m3u8'),'utf8')
const rates=[...manifest.matchAll(/AVERAGE-BANDWIDTH=(\d+)/g)].map(m=>Number(m[1])/1e6)
const adaptive=process.argv.includes('--adaptive')
const lighter=process.argv.includes('--lighter')
const sameSize=process.argv.includes('--same-size')
const prefix=sameSize ? 'same' : 'link'
if ((lighter || sameSize) && !existsSync(file('light_012.ts'))) {
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-i','link0.m3u8',
    '-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-threads','3','-g','48','-keyint_min','48',
    '-sc_threshold','0','-x264-params','nal-hrd=cbr:force-cfr=1','-b:v','1650k','-minrate','1650k',
    '-maxrate','1650k','-bufsize','1650k','-c:a','copy','-f','hls','-hls_time','2',
    '-hls_playlist_type','vod','-hls_segment_filename','light_%03d.ts','light.m3u8'],{cwd:dir,stdio:'inherit'})
}
if (sameSize) {
  const low='#EXT-X-STREAM-INF:BANDWIDTH=1980000,AVERAGE-BANDWIDTH=1800000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"\nlight.m3u8'
  writeFileSync(file('same-master.m3u8'),manifest.replace(/#EXT-X-STREAM-INF:[^\n]*\nlink1\.m3u8/,low))
}
if ((adaptive || sameSize) && !existsSync(file(prefix+'-manifest.mpd'))) {
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-i','link0.m3u8','-i',sameSize?'light.m3u8':'link1.m3u8',
    '-map','0:v','-map','1:v','-map','0:a','-c','copy','-tag:v','avc1','-tag:a','mp4a',
    '-b:v:0','3800k','-b:v:1',sameSize?'1650k':'650k','-bsf:a','aac_adtstoasc','-f','dash','-seg_duration','2',
    '-use_template','1','-use_timeline','1','-init_seg_name',prefix+'-init-$RepresentationID$.m4s',
    '-media_seg_name',prefix+'-seg-$RepresentationID$-$Number%05d$.m4s','-adaptation_sets','id=0,streams=v id=1,streams=a',
    prefix+'-manifest.mpd'],{cwd:dir,stdio:'inherit'})
}
const browser=await chromium.launch({channel:process.env.BROWSER || 'chrome',headless:true})
const old=process.argv[2]
const current='release/Vesper.html'
const builds=lighter ? [['single',current],['lighter',current]] : adaptive || sameSize ? [['hls',current],['dash',current]] :
  old ? [['previous',old],['minimum',current]] : [['minimum',current]]
const seconds=adaptive ? 23 : sameSize ? 15 : 12, latency=50
const results=[]
async function measure([mode,html],mbps) {
  const server=await service()
  const source=mode==='dash' ? {...sources[1],play_url:'/media/'+prefix+'-manifest.mpd'} :
    {...sources[0],play_url:'/media/'+prefix+'-master.m3u8'}
  server.config.original=source.language_code
  server.config.resolve=async (_,query)=>{
    if (mode!=='lighter') return {streams:[source],captions:[]}
    if (!query.has('after')) return {streams:[source],source_status:{checked:0,pending:['VidFast']}}
    await new Promise(resolve=>setTimeout(resolve,2400))
    const light={...source,key:'lighter',providerName:'VidFast',server:'main',bandwidth:1950000,play_url:'/media/light.m3u8'}
    return {streams:[light],source_status:{checked:1,pending:[]}}
  }
  const page=await browser.newPage({viewport:{width:1280,height:800},reducedMotion:'reduce'})
  try {
    await connect(page,server)
    await page.goto(pathToFileURL(resolve(html)).href)
    await page.locator('#enter').click()
    await page.locator('.feature .primary').waitFor()
    const network=await page.context().newCDPSession(page)
    await network.send('Network.enable')
    const throttle = rate => network.send('Network.emulateNetworkConditions',{offline:false,latency,
      downloadThroughput:rate*1e6/8,uploadThroughput:10e6/8})
    await throttle(mbps)
    await page.evaluate(()=>{
      let start,first,initialTime,waiting,stalls=0,stallTime=0
      const levels=[]
      document.addEventListener('click',e=>{
        if(e.target.closest('.feature .primary')) start=performance.now()
      },true)
      for(const name of ['playing','waiting','resize']) document.addEventListener(name,e=>{
        const v=e.target
        if (!(v instanceof HTMLVideoElement) || !start) return
        const now=performance.now()
        if (name==='playing') {
          first??=now
          initialTime??=v.currentTime
          if(waiting!==undefined){stalls++;stallTime+=now-waiting;waiting=undefined}
        }
        if(name==='waiting' && first && !v.seeking && !v.paused) waiting??=now
        if(first && v.videoHeight && levels.at(-1)?.height!==v.videoHeight)
          levels.push({at:+v.currentTime.toFixed(2),height:v.videoHeight})
      },true)
      window.measure=()=>{
        const elapsed=performance.now()-first
        const played=(document.querySelector('#player video').currentTime-initialTime)*1000
        return {startMs:Math.round(first-start),stalls,stallMs:Math.round(stallTime),levels,
          elapsedMs:Math.round(elapsed),extraMs:Math.round(elapsed-played)}
      }
    })
    await page.locator('.feature .primary').click()
    if (adaptive) {
      const at = n => page.waitForFunction(t=>document.querySelector('#player video')?.currentTime>=t,n,{timeout:20000})
      await at(.1)
      await page.keyboard.press('q')
      await page.locator('[data-do="quality-auto"]').click()
      await page.keyboard.press('q')
      assert.equal(await page.locator('[data-do="quality-auto"]').getAttribute('aria-pressed'),'true')
      await page.keyboard.press('Escape')
      await at(3)
      await throttle(1.6)
      await at(11)
      await throttle(12)
    } else if (sameSize) {
      await page.waitForFunction(()=>document.querySelector('#player video')?.currentTime>=6,null,{timeout:20000})
      await throttle(13)
    }
    await page.waitForFunction(n=>document.querySelector('#player video')?.currentTime>=n,seconds,{timeout:45000})
    const metrics=await page.evaluate(()=>window.measure())
    if (lighter) {
      assert.equal(server.calls.some(c=>c.path==='/media/light.m3u8'),mode==='lighter')
      assert.ok(metrics.levels.every(l=>l.height===1080),'resolution dropped below the HD floor')
      assert.ok(metrics.extraMs>=-300,'unexpected playhead jump')
    }
    const media=server.calls.filter(c=>c.path.endsWith('.ts') || /(?:link|same)-seg-[01]-/.test(c.path))
    if (sameSize) {
      const encodes=media.map(c=>/light_|same-seg-1-/.test(c.path)?'L':'H').join('')
      console.log(mode,'segment requests (H = rich, L = lean)',encodes)
      assert.match(encodes,/^H+L+H+/)
      assert.ok(metrics.levels.length && metrics.levels.every(l=>l.height===1080))
    }
    const result={mode,mbps,...metrics,firstSegment:media[0]?.path,
      firstIntervalMs:media[1]?.time-media[0]?.time}
    if(adaptive) console.log('Segment requests',media.map(c=>((c.time-media[0].time)/1000).toFixed(1)+'s '+
      (c.path.match(/link(?:-seg-)?([01])/)[1]==='0' ? 'HD' : 'SD')).join(', '))
    console.log(JSON.stringify(result))
    return result
  } finally {await page.close();await server.close()}
}
try {
  console.log('HLS target Mbps',sameSize ? [rates[0],1.8] : rates,'sample duration',seconds,'seconds')
  const rounds=Number(process.env.VESPER_ROUNDS || 1)
  for(let round=1;round<=rounds;round++) for (const mbps of lighter ? [3] : adaptive ? [8] : sameSize ? [3.1] : [8,3]) {
    const order=round%2 ? builds : [...builds].reverse()
    for(const build of order) {
      results.push({round,...await measure(build,mbps)})
      const profile=adaptive ? [[0,8],[3,1.6],[11,12]] : sameSize ? [[0,3.1],[6,13]] : undefined
      const filename=lighter ? 'lighter-network' : adaptive ? 'auto-network' : sameSize ? 'same-size-network' : 'network'
      writeFileSync('.dev/'+filename+'.json',JSON.stringify({seconds,latency,rates,profile,results},null,2))
    }
  }
  if (adaptive) for (const {mode,levels} of results) {
    const low=levels.find(l=>l.at>=3 && l.height===360)
    assert.ok(levels[0].height===1080 && low,mode+' did not step down during the slowdown')
    assert.ok(levels.some(l=>l.at>Math.max(11,low.at) && l.height===1080),mode+' did not recover to 1080p')
  }
} finally { await browser.close() }
