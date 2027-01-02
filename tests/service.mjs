// A real loopback HTTP service for deterministic streaming, CORS and Range checks.
// Only the generated test signal is served. No API credentials or third-party media.
import { createServer, get } from 'node:http'
import { randomBytes, createHash } from 'node:crypto'
import { presence } from '../server/presence.mjs'
import { readFileSync, existsSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { once } from 'node:events'
import { attachParties } from '../server/party.mjs'

const title = (type,id,name) => ({
  type,id,title:name,year:'2023',rating:7.2,overview:'A short description for the catalogue.',
  backdrop:'/backdrop.jpg',poster:'/poster.jpg',
})
const series = Array.from({length:10},(_,i)=>title('tv',i+1,i ? 'Test series ' + (i+1) : 'Season Test'))
const movies = Array.from({length:9},(_,i)=>title('movie',i+1,i ? 'Test film ' + (i+1) : 'Feature Test'))
const anime = (type,page) => Array.from({length:page==='2'?1:3},(_,i)=>title(type,page==='2'?599:500+i+(type==='tv'?0:50),
  (page==='2'?'Anime next ':'Anime ')+(type==='tv'?'series ':'film ')+(i+1)))
export const sources = [
  {key:'one',kind:'hls',server:'North',providerName:'VidRock',width:1920,height:1080,language:'English',language_code:'en',original:true,play_url:'/media/master.m3u8?token=abc%2Bdef',url:'https://upstream.invalid/video'},
  {key:'two',kind:'dash',server:'East',providerName:'VidLink',width:1920,height:1080,language:'Tamil',language_code:'ta',original:false,play_url:'/media/manifest.mpd',url:'https://upstream.invalid/dash'},
  {key:'three',kind:'file',server:'South',providerName:'VidLink',width:1920,height:1080,language:'English',language_code:'en',original:true,play_url:'/media/fullhd.mp4'},
  {key:'four',kind:'file',server:'West',width:1920,height:800,language:'French',language_code:'fr',original:false,play_url:'/media/cinema.mp4'},
]
export const tracks = [
  {source:'vidlink',url:'/api/sub?track=en',language:'English',code:'en',default:true,raw:'https://upstream.invalid/caption'},
  {source:'vidrock',url:'/api/sub?track=ta',language:'Tamil',code:'ta'},
  {source:'vidrock',url:'/api/sub?track=alt',language:'English',code:'en'},
]
const mime = {'.m3u8':'application/vnd.apple.mpegurl','.ts':'video/mp2t','.mp4':'video/mp4','.m4s':'video/mp4','.mpd':'application/dash+xml','.webm':'video/webm'}
const fixture = resolve('.dev/media')
export const pause = ms => new Promise(resolve=>setTimeout(resolve,ms))

export async function service(partyOptions) {
  const calls = []
  const token = randomBytes(32).toString('hex')
  const viewers = presence({local:true,verifier:createHash('sha256').update(token).digest('hex')})
  const config = {
    metadataDelay:0, original:'en',
    home:()=>({hero:series[0],rows:[{title:'Trending Now',items:movies},{title:'Series',items:series}]}),
    search:q=>({results:q==='lookup' ? [title('movie',98,'Lookup result')] : []}),
    resolve:()=>({streams:sources,captions:tracks,partial:false}),
    captions:()=>({captions:[],available:false}),
    sub:q=>q==='ta'?'1\r\n00:00:00,000 --> 00:00:35,000\r\nவணக்கம்!'
      : 'WEBVTT\n\n00:00.000 --> 00:35.000\n' + (q==='alt' ? 'Alternate caption.' : 'The first time a caption appeared.'),
  }
  const server = createServer(async(req,res)=>{
    const url = new URL(req.url,'http://localhost')
    const p = url.pathname, q = url.searchParams
    const number = calls.filter(c=>c.path===p).length + 1
    calls.push({path:p,query:Object.fromEntries(q),time:Date.now(),range:req.headers.range,raw:req.url})
    if (p === '/api/presence' || p === '/api/owner/viewers') return viewers.handle(req,res,p)
    if (!config.noCorsMedia || !p.startsWith('/media/')) res.setHeader('Access-Control-Allow-Origin','*')
    res.setHeader('Access-Control-Allow-Headers','Range, Content-Type, Cache-Control')
    res.setHeader('Access-Control-Expose-Headers','Content-Range, Accept-Ranges, Content-Length')
    res.setHeader('Access-Control-Allow-Private-Network','true')
    res.setHeader('Cache-Control','no-store')
    if (req.method==='OPTIONS') return res.writeHead(204).end()
    function json(o) {
      if (o == null) return res.writeHead(503).end()
      res.setHeader('Content-Type','application/json')
      res.end(JSON.stringify(o))
    }
    try {
      if (p==='/vesper/') {
        res.setHeader('Content-Type','text/html; charset=utf-8')
        return res.end(readFileSync(resolve('release/Vesper.html')))
      }
      if (p==='/api/home') return json(await config.home())
      if (p==='/api/browse') {
        const tv=q.get('type')==='tv'
        return json({page:Number(q.get('page')),pages:2,items:q.get('page')==='2'
          ? [title(q.get('type'),77,'Next page')] : tv ? series : movies})
      }
      if (p==='/api/anime') {
        const type=q.get('type'), page=q.get('page')
        return json({page:Number(page),pages:2,items:anime(type,page)})
      }
      if (p==='/api/search') return json(await config.search(q.get('q')))
      if (p==='/api/title') {
        if (config.metadataDelay) await pause(config.metadataDelay)
        const type=q.get('type'), id=Number(q.get('id'))
        const t = (type==='tv'?series:movies).find(t=>t.id===id) ?? title(type,id,'Lookup result')
        return json({...t,original_language:id>=500?'ja':config.original,genres:['Drama'],runtime:type==='movie'?95:null,
          seasons:type==='tv'?[{n:1,episodes:4,name:'Season 1'},{n:2,episodes:4,name:'Season 2'}]:[]})
      }
      if (p==='/api/season') {
        const season=q.get('n')
        return json({episodes:Array.from({length:4},(_,i)=>({n:i+1,title:'Part ' + season + '.' + (i+1),runtime:42,overview:'Test episode.'}))})
      }
      if (p==='/api/resolve') return json(await config.resolve(number,q))
      if (p==='/api/captions') return json(await config.captions(number,q))
      if (p==='/api/sub') {
        const text=await config.sub(q.get('track'))
        if (!text) return res.writeHead(404).end()
        res.setHeader('Content-Type','text/vtt; charset=utf-8')
        return res.end(text)
      }
      if (/^\/media\/[a-zA-Z0-9_-]+\.(?:m3u8|mpd|m4s|mp4|webm|ts)$/.test(p)) {
        const file = resolve(fixture,p.slice(7))
        if (existsSync(file)) {
          let bytes=readFileSync(file)
          const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
          res.setHeader('Content-Type',mime[extname(file)])
          res.setHeader('Accept-Ranges','bytes')
          if (range) {
            const start=Number(range[1]), end=Math.min(range[2] ? Number(range[2]) : bytes.length-1,bytes.length-1)
            if (start>end) return res.writeHead(416).end()
            res.statusCode=206
            res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+bytes.length)
            bytes=bytes.subarray(start,end+1)
          }
          res.setHeader('Content-Length',bytes.length)
          return res.end(bytes)
        }
      }
      res.writeHead(404).end()
    } catch { if (!res.headersSent) res.writeHead(500); res.end() }
  })
  // Local fixtures must never contact a real TURN account from the environment.
  const parties=attachParties(server,{...partyOptions,callOptions:{
    cloudflare:{keyId:'',token:''}, turnix:{token:''}, ...partyOptions?.callOptions,
  }})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const base='http://127.0.0.1:'+server.address().port
  const report = () => new Promise((resolve,reject) => {
    get(base + '/api/owner/viewers',{headers:{authorization:'Bearer ' + token}},async res => {
      try {
        if (res.statusCode !== 200) throw Error('Viewer report HTTP ' + res.statusCode)
        let data = ''
        for await (const chunk of res.setEncoding('utf8')) data += chunk
        resolve(JSON.parse(data))
      } catch (error) { reject(error) }
    }).on('error',reject)
  })
  return {base,calls,config,parties,report,close:async()=>{
    parties.close()
    const closed = once(server,'close')
    server.close()
    server.closeAllConnections()
    await closed
  }}
}
export async function connect(page,server,partyServer=server,returning=true) {
  await page.addInitScript(([base,party,returning])=>{
    if (returning && location.protocol.startsWith('http') && !localStorage.getItem('vesper.viewer')) {
      localStorage.setItem('vesper.viewer',JSON.stringify({name:'Test viewer',browser:crypto.randomUUID().replaceAll('-','')}))
    }
    if (!localStorage.getItem('vesper.apiBase')) localStorage.setItem('vesper.apiBase',JSON.stringify(base))
    if (party && !localStorage.getItem('vesper.partyBase')) localStorage.setItem('vesper.partyBase',JSON.stringify(party))
  },[server.base,partyServer?.base,returning])
  await page.route('https://image.tmdb.org/**',route=>route.fulfill({
    contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#2f435b"/></svg>',
  }))
}
