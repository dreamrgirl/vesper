// Generate deterministic test signals only. No catalogue media is downloaded.
import { execFileSync } from 'node:child_process'
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const dir = resolve('.dev/media')
mkdirSync(dir,{recursive:true})
function ffmpeg(...args) {
  execFileSync('ffmpeg',['-loglevel','error','-nostdin','-y',...args],{cwd:dir,stdio:'inherit'})
}
if (!existsSync(resolve(dir,'complete-v2'))) {
  const inputs = ['-f','lavfi','-i','testsrc2=size=640x360:rate=15:duration=36',
    '-f','lavfi','-i','anoisesrc=d=36:c=pink:r=44100:a=0.003:seed=55']
  const encode = ['-c:v','libx264','-g','30','-keyint_min','30','-sc_threshold','0',
    '-preset','veryfast','-pix_fmt','yuv420p','-threads','2','-crf','34','-c:a','aac','-b:a','48k']
  ffmpeg(...inputs,...encode,'-movflags','+faststart','video.mp4')
  ffmpeg('-i','video.mp4','-c:v','libvpx-vp9','-c:a','libopus','-threads','2','-deadline','realtime',
    '-cpu-used','8','-b:v','180k','-vf','scale=320:180','video.webm')
  ffmpeg('-i','video.mp4','-vf','scale=480:270',...encode,'-movflags','+faststart','secondary.mp4')
  ffmpeg('-f','lavfi','-i','testsrc=size=1920x1080:rate=15:duration=36','-i','video.mp4',
    '-map','0:v','-map','1:a',...encode,'-movflags','+faststart','fullhd.mp4')
  ffmpeg('-i','fullhd.mp4','-vf','crop=1920:800',...encode,'-movflags','+faststart','cinema.mp4')
  const mapped = ['-i','fullhd.mp4','-map','0:v','-map','0:v','-map','0:v','-map','0:a',
    '-filter:v:1','scale=640:360','-filter:v:2','scale=320:180',...encode]
  ffmpeg(...mapped,'-map','0:a','-map','0:a','-f','hls','-var_stream_map','v:0,a:0 v:1,a:1 v:2,a:2','-hls_time','2',
    '-hls_playlist_type','vod','-master_pl_name','master.m3u8','-hls_segment_filename','s%v_%03d.ts','video%v.m3u8')
  ffmpeg(...mapped,'-f','dash','-seg_duration','2','-use_template','1','-use_timeline','1',
    '-adaptation_sets','id=0,streams=v id=1,streams=a','manifest.mpd')
  // A deliberately incorrect master label exercises the decoded frame check.
  writeFileSync(resolve(dir,'fake.m3u8'),'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\nvideo1.m3u8\n')
  writeFileSync(resolve(dir,'sd.m3u8'),'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=200000,RESOLUTION=640x360\nvideo1.m3u8\n')
  writeFileSync(resolve(dir,'complete-v2'),'ok')
}
// Different bitrates keep both variants distinct. The first lies about its size.
writeFileSync(resolve(dir,'backup.m3u8'),'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1920x1080\nvideo1.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\nvideo0.m3u8\n')
// One HLS media playlist changes to a low-resolution encode after four seconds.
const change = readFileSync(resolve(dir,'video0.m3u8'),'utf8').replaceAll('\r\n','\n')
  .replace(/s0_(\d+)\.ts/g,(path,n)=>Number(n)<2 ? path : 's1_'+n+'.ts')
  .replace('#EXTINF:2.000000,\ns1_002.ts','#EXT-X-DISCONTINUITY\n#EXTINF:2.000000,\ns1_002.ts')
writeFileSync(resolve(dir,'change.m3u8'),change)
const wrongDash = readFileSync(resolve(dir,'manifest.mpd'),'utf8')
  .replace(/bandwidth="\d+" width="1920" height="1080"/,'bandwidth="5000000" width="1920" height="1080"')
  .replace(/bandwidth="\d+" width="640" height="360"/,'bandwidth="800000" width="1920" height="1080"')
writeFileSync(resolve(dir,'backup.mpd'),wrongDash)
// Keep the misleading highest-bitrate case separate from tie-break tests.
const hlsBackup = readFileSync(resolve(dir,'backup.m3u8'),'utf8')
writeFileSync(resolve(dir,'wrong-high.m3u8'),hlsBackup.replace('2000000','8000000'))
writeFileSync(resolve(dir,'wrong-high.mpd'),wrongDash.replace('bandwidth="800000"','bandwidth="8000000"'))

// Distinct paths let the tests assert which audio was actually requested,
// including the very first segment. Both tracks contain generated noise.
if (!existsSync(resolve(dir,'audio-v1'))) {
  const hls = ['-f','hls','-hls_time','2','-hls_playlist_type','vod']
  ffmpeg('-i','fullhd.mp4','-map','0:v','-c','copy',...hls,'-hls_segment_filename','silent_%03d.ts','silent.m3u8')
  ffmpeg('-i','fullhd.mp4','-map','0:a','-c','copy',...hls,'-hls_segment_filename','eng_%03d.ts','english.m3u8')
  const noise = ['-f','lavfi','-i','anoisesrc=d=36:c=pink:r=44100:a=0.003:seed=71']
  ffmpeg(...noise,'-c:a','aac','-b:a','48k',...hls,'-hls_segment_filename','kor_%03d.ts','korean.m3u8')
  writeFileSync(resolve(dir,'languages.m3u8'),'#EXTM3U\n#EXT-X-VERSION:3\n'+
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="sound",LANGUAGE="en",NAME="English",DEFAULT=YES,AUTOSELECT=YES,URI="english.m3u8"\n'+
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="sound",LANGUAGE="ko-KR",NAME="Korean",DEFAULT=NO,AUTOSELECT=YES,URI="korean.m3u8"\n'+
    '#EXT-X-STREAM-INF:BANDWIDTH=550000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="sound"\nsilent.m3u8\n')
  ffmpeg('-i','fullhd.mp4',...noise,'-map','0:v','-map','0:a','-map','1:a','-c:v','copy','-c:a','aac','-b:a','48k',
    '-metadata:s:a:0','language=eng','-metadata:s:a:1','language=kor',
    '-f','dash','-seg_duration','2','-use_template','1','-use_timeline','1',
    '-init_seg_name','init-lang$RepresentationID$.m4s','-media_seg_name','lang$RepresentationID$-$Number%05d$.m4s',
    '-adaptation_sets','id=0,streams=0 id=1,streams=1 id=2,streams=2','languages.mpd')
  ffmpeg('-i','fullhd.mp4','-vf','scale=1280:720','-c:v','libx264','-threads','2','-preset','veryfast',
    '-crf','34','-c:a','copy','-movflags','+faststart','original720.mp4')
  writeFileSync(resolve(dir,'audio-v1'),'ok')
}
