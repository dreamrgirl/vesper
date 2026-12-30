import {test} from 'node:test'
import assert from 'node:assert/strict'
import {apiBase,normalizeBase,mediaUrl,parseTitle,resolution,captionLabel} from '../src/api.ts'
import {titleKey,firstEpisode,nextEpisode,seasons,tmdb} from '../src/catalog.ts'

test('API base strips trailing slashes and rejects unsafe schemes and credentials',()=>{
  assert.equal(normalizeBase(' https://example.test/v2/// '),'https://example.test/v2')
  for(const value of ['bad','file:///tmp','https://a:b@example.test','javascript:alert(1)','https://example.test/?token=value'])
    assert.throws(()=>normalizeBase(value))
  assert.equal(mediaUrl('/api/proxy?url=x%2By&o=abc'),apiBase+'/api/proxy?url=x%2By&o=abc')
  assert.equal(mediaUrl('https://example.test/dash/file.mpd'),'https://example.test/dash/file.mpd')
  for(const value of ['data:abc','//evil.invalid/',null,'javascript:something','file:///tmp']) assert.equal(mediaUrl(value),'')
})

test('the resolver uses validated playback and merged caption URLs, including opaque paths',()=>{
  const source=resolution({streams:[
    {url:'https://invalid.invalid/missing'},
    {kind:'file',play_url:'javascript:bad'},
    {kind:'hls',play_url:'/api/proxy?url=x',hd_play_url:'/api/proxy?url=x&min_hd=1',original:true,provider:'vidrock',width:1280,height:720,server:'North'},
    {kind:'dash',play_url:'/dash/123/index.mpd',quality:'480p',original:false,language:'Hindi'},
  ],captions:[
    {raw:'https://invalid.invalid/raw',language:'English'},
    {url:'/api/sub?url=x',language:'English',source:'vidlink',default:true},
    {url:'/api/sub?url=y',language:'English',source:'vidrock'}
  ],partial:true})
  assert.equal(source.partial,true)
  assert.deepEqual(source.streams.map(s=>[s.kind,s.height,s.original]),[['hls',720,true],['dash',480,false]])
  assert.equal(source.streams[1].play_url,apiBase+'/dash/123/index.mpd')
  assert.equal(source.streams[0].hd_play_url,apiBase+'/api/proxy?url=x&min_hd=1')
  assert.equal(source.streams[0].width,1280)
  assert.equal(resolution({streams:[{kind:'hls',play_url:'/main.m3u8',hd_play_url:'javascript:bad'}]}).streams[0].hd_play_url,undefined)
  assert.deepEqual(source.captions.map(captionLabel),['English · VidLink','English · VidRock'])
  assert(!JSON.stringify(source).includes('invalid.invalid'))
})

test('type and numeric TMDB id identify catalogue records, sparse seasons support direct play and Next',()=>{
  assert.equal(parseTitle({type:'person', id:12,title:'Name'}),undefined)
  assert.equal(parseTitle({type:'tv',id:'fiction',title:'Slug'}),undefined)
  const title=parseTitle({type:'tv',id:'550',title:'Series',seasons:[{n:2,episodes:3},{n:0,episodes:1},{n:5,episodes:4}]})
  assert.equal(title.id,550)
  assert.equal(titleKey(title),'tv:550')
  assert.deepEqual(seasons(title),[0,2,5])
  assert.equal(firstEpisode(title).season,2)
  assert.equal(nextEpisode(title,{season:2,number:3}).season,5)
  assert.equal(nextEpisode(title,{season:5,number:4}),undefined)
  assert.equal(tmdb('/123.jpg','w1280'),'https://image.tmdb.org/t/p/w1280/123.jpg')
  assert.equal(tmdb('//unexpected.invalid/123.jpg','w1280'),'')
})

test('only playable media may become sources, even when a provider advertises an external player',()=>{
  const streams=[
    {kind:'iframe',play_url:'https://example.test/watch'},
    {type:'embed',play_url:'/external'},
    {type:'text/html; charset=UTF-8',play_url:'/whatever'},
    {kind:'file',play_url:'/player.html?video=1'},
    {provider:'vidfast',embed_url:'https://example.test/embed',url:'https://example.test/movie/1'},
    {provider:'vidfast',kind:'hls',play_url:'/media/index.m3u8',hd_play_url:'/player.htm'},
    {provider:'vidfast',kind:'file',play_url:'/opaque?token=a%2Bb'},
  ]
  const result=resolution({streams})
  assert.deepEqual(result.streams.map(s=>s.play_url),[apiBase+'/media/index.m3u8',apiBase+'/opaque?token=a%2Bb'])
  assert.equal(result.streams[0].hd_play_url,undefined)
})

test('only recognized failure codes for unavailable providers survive the API boundary',()=>{
  const source_status={checked:3,pending:[],unavailable:['VidFast','Videasy','VidSpark']}
  assert.deepEqual(resolution({source_status}).status,source_status)
  const issues={VidFast:'http_403',Videasy:'https://private.invalid/?token=secret',VidSpark:'timeout',VixSrc:'http_500'}
  assert.deepEqual(resolution({source_status:{...source_status,issues}}).status,
    {...source_status,issues:{VidFast:'http_403',VidSpark:'timeout'}})
})
