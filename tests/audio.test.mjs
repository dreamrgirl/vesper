import test from 'node:test'
import assert from 'node:assert/strict'
import { languageCode, languageName } from '../server/languages.mjs'
import { audioStreams, orderStreams, dashMetadata, hlsAudio } from '../server/audio.mjs'
import { resolution } from '../src/api.ts'
import { initialSource, orderedSources, audioChoice } from '../src/audio.ts'

test('language names, native names, regions and ISO 639-2 metadata give the same identity',()=>{
  for (const [code,labels] of Object.entries({
    ko:['Korean','kor','ko-KR','한국어'], en:['en_US','english','eng','English (US)'],
    ta:['Tamil','தமிழ்','TAM','ta-IN'], te:['తెలుగు','tel'], hi:['हिंदी','hin','hi-IN'],
    ml:['ml','മലയാളം','mal'], kn:['kannada','ಕನ್ನಡ','kan'], ja:['日本語','jpn'],
    yue:['yue','Cantonese','cn'], es:['es-419','Español'], fr:['fre','fra','français'],
  })) {
    for(const label of labels) assert.equal(languageCode(label),code,label)
  }
  for(const bad of ['OST','und','Multi','mul','zxx','Unknown','original','Tamil / English','',null,12,'constructor'])
    assert.equal(languageCode(bad),'',String(bad))
  assert.equal(languageName('kor'),'Korean')
})

test('a provider cannot promote a higher-resolution dub or mislabel a missing language',()=>{
  const source = (key,language_code,height,width)=>({key,language_code,height,width,kind:'file',play_url:'/'+key})
  const pool = [source('dub','eng',2160,3840),source('unk','OST',1080),source('low','ko',720),source('wide','kor',800,1920)]
  const server = orderStreams(pool.flatMap(s=>audioStreams(s,'ko')))
  assert.deepEqual(server.map(s=>s.key),['wide','low','dub','unk'])
  assert.equal(server.find(s=>s.key==='unk').original,null)
  const {streams}=resolution({streams:[{...pool[0],original:true},...pool.slice(1)],original:'Korean'})
  assert.equal(streams[0].original,false)
  assert.equal(initialSource(streams),3)
  assert.equal(orderedSources(streams)[0].s.language,'Korean')
  assert.equal(initialSource(streams,audioChoice(streams[0])),0)
  assert.equal(initialSource(streams.slice(0,2)),-1)
})

test('adaptive manifests expose distinct spoken languages and ignore subtitles',()=>{
  const hls = ['#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="eng",NAME="English, stereo",DEFAULT=YES',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="ko-KR",NAME="Korean",DEFAULT=NO',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="b",LANGUAGE="kor",NAME="Korean 5.1"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="cc",LANGUAGE="ta",NAME="Tamil"'].join('\n')
  const mpd = '<MPD><Period><AdaptationSet lang="de" contentType="text"/>'+
    '<AdaptationSet contentType="audio" lang="eng"><Label lang="fr">English</Label></AdaptationSet>'+
    '<AdaptationSet lang="kor"><Representation mimeType="audio/mp4"/></AdaptationSet>'+
    '<AdaptationSet contentType="video" lang="ja"><Representation height="800" width="1920"/>'+
    '<Representation height="360" width="640"/></AdaptationSet></Period></MPD>'
  assert.deepEqual(hlsAudio(hls),['en','ko'])
  assert.deepEqual(dashMetadata(mpd),{audio_tracks:['en','ko'],width:1920,height:800})
  const streams=orderStreams(audioStreams({key:'a',audio_tracks:hlsAudio(hls),play_url:'/api/proxy?id=1'},'ko'))
  assert.deepEqual(streams.map(s=>[s.language,s.original]),[['Korean',true],['English',false]])
  assert.equal(streams[0].play_url,streams[1].play_url)
  assert.notEqual(streams[0].key,streams[1].key)
  assert.equal(streams[0].key,'a')
})
