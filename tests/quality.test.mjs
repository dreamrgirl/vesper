import test from 'node:test'
import assert from 'node:assert/strict'
import { bitrateSelector, isFullHD, resolutionLabel } from '../src/quality.ts'
import { isHd, nativeHdMaster, parseMaster } from '../server/quality.mjs'

test('the native filter and the player agree on wide and standard Full HD', () => {
  for (const [width,height,accepted,label] of [
    [1920,1080,true,'1080p'], [1920,800,true,'1080p [Widescreen]'],
    [1920,804,true,'1080p [Widescreen]'], [1920,720,true,'1080p [Widescreen]'],
    [3840,1600,true,'4K [Widescreen]'], [3840,2160,true,'4K'],
    [1920,480,false,'480p'], [1600,800,false,'800p'], [1280,720,false,'720p'],
    [640,360,false,'360p']
  ]) {
    const size={width,height}
    assert.equal(isHd(size),accepted)
    assert.equal(isFullHD(size),accepted)
    assert.equal(resolutionLabel(size),label)
  }
})

const header = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="en",NAME="English",URI="en.m3u8"\n' +
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="cc",NAME="French",URI="sub.m3u8"\n'
const cinema='#EXT-X-STREAM-INF:BANDWIDTH=4200000,RESOLUTION=1920x800,AUDIO="en",SUBTITLES="cc"\ncinema.m3u8?id=2%2B3\n'
const full='#EXT-X-STREAM-INF:BANDWIDTH=5900000,RESOLUTION=1920x1080\nhd.m3u8\n'
const sd='#EXT-X-STREAM-INF:BANDWIDTH=490000,RESOLUTION=854x480\nlow.m3u8\n'
const unknown='#EXT-X-STREAM-INF:BANDWIDTH=3900000\nunknown.m3u8\n'

test('same-size bitrate selection backs off after two slow samples and recovers with headroom',()=>{
  const select=bitrateSelector(new Map([['lean',1000],['middle',3000],['rich',6000]]))
  assert.equal(select('rich',4000,1),undefined)
  assert.equal(select('rich',4000,1),'middle')
  for(let n=0;n<4;n++) assert.equal(select('middle',7800,1),undefined)
  assert.equal(select('middle',9000,1),undefined)
  assert.equal(select('middle',9000,1),undefined)
  assert.equal(select('middle',9000,1),'rich')
  assert.equal(select('rich',6000,2),undefined)
  assert.equal(select('rich',6000,2),'lean')
  assert.equal(parseMaster(header+full+sd.replace('490000','9900000')).bandwidth,5900000)
})

test('native HLS keeps alternate audio, subtitles, signed queries and all Full HD variants', () => {
  const mixed=(header+sd+cinema+unknown+full).replaceAll('\n','\r\n')
  assert.equal(nativeHdMaster(mixed),header+cinema+full)
  assert.deepEqual(parseMaster(mixed),{height:1080,width:1920,bandwidth:5900000,variants:4})
  assert.deepEqual(parseMaster(header+cinema+sd),{height:800,width:1920,bandwidth:4200000,variants:2})
  assert.equal(parseMaster(cinema.replace('BANDWIDTH=', 'AVERAGE-BANDWIDTH=3000000,BANDWIDTH=')).bandwidth,4200000)
})

test('native HLS leaves media untouched and only permits unknown sizes when needed', () => {
  const media='#EXTM3U\r\n#EXT-X-TARGETDURATION:2\r\n#EXTINF:2,\r\npart.ts\r\n#EXT-X-ENDLIST\r\n'
  assert.equal(nativeHdMaster(media),media)
  assert.equal(nativeHdMaster(header+sd),null)
  assert.equal(nativeHdMaster(header+unknown+sd),header+unknown)
  assert.equal(nativeHdMaster(header+'#EXT-X-STREAM-INF:RESOLUTION=1920x1080\n'),null)
})
