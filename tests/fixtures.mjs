// Generate deterministic test signals only. No catalogue media is downloaded.
import { execFileSync } from 'node:child_process'
import { mkdirSync, existsSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const dir = resolve('.dev/media')
mkdirSync(dir,{recursive:true})
function ffmpeg(...args) {
  execFileSync('ffmpeg',['-loglevel','error','-nostdin','-y',...args],{cwd:dir,stdio:'inherit'})
}
if (!existsSync(resolve(dir,'complete-v1'))) {
  const inputs = ['-f','lavfi','-i','testsrc2=size=640x360:rate=15:duration=36',
    '-f','lavfi','-i','anoisesrc=d=36:c=pink:r=44100:a=0.003:seed=55']
  const encode = ['-c:v','libx264','-g','30','-keyint_min','30','-sc_threshold','0',
    '-preset','veryfast','-pix_fmt','yuv420p','-threads','2','-crf','34','-c:a','aac','-b:a','48k']
  ffmpeg(...inputs,...encode,'-movflags','+faststart','video.mp4')
  ffmpeg('-i','video.mp4','-c:v','libvpx-vp9','-c:a','libopus','-threads','2','-deadline','realtime',
    '-cpu-used','8','-b:v','180k','-vf','scale=320:180','video.webm')
  ffmpeg('-i','video.mp4','-vf','scale=480:270',...encode,'-movflags','+faststart','secondary.mp4')
  const mapped = ['-i','video.mp4','-map','0:v','-map','0:v','-map','0:a','-filter:v:1','scale=320:180',...encode]
  ffmpeg(...mapped,'-map','0:a','-f','hls','-var_stream_map','v:0,a:0 v:1,a:1','-hls_time','2',
    '-hls_playlist_type','vod','-master_pl_name','master.m3u8','-hls_segment_filename','s%v_%03d.ts','video%v.m3u8')
  ffmpeg(...mapped,'-f','dash','-seg_duration','2','-use_template','1','-use_timeline','1',
    '-adaptation_sets','id=0,streams=v id=1,streams=a','manifest.mpd')
  writeFileSync(resolve(dir,'complete-v1'),'ok')
}
