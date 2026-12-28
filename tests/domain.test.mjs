import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSubtitles, captionAt, cueFrame, readSubtitles } from '../src/captions.ts'
import { clock, spoken, esc } from '../src/utils.ts'
import { titleKey, nextEpisode, seasons, tmdb } from '../src/catalog.ts'
import { setPosition, resumeEpisode, forget, inProgress, getPosition, positionKey } from '../src/history.ts'
import { parseFileName, importFiles, subtitleFiles } from '../src/local.ts'

test('SRT BOM, CRLF, multiple lines, markup, Unicode and decimals', async () => {
  const srt = '\ufeff1\r\n00:00:01,200 --> 00:00:03,500\r\n<i>வணக்கம்</i>\r\nخوش آمدید\r\n\r\n2\r\n00:00:03,500 --> 01:01:03,500\r\n<b>Yes &amp; no.</b>'
  const cues = parseSubtitles(srt)
  assert.equal(cues.length, 2)
  assert.equal(captionAt(cues, 1.199),'')
  assert.equal(captionAt(cues, 1.2),'வணக்கம்\nخوش آمدید')
  assert.equal(captionAt(cues, 3.5),'Yes & no.')
  assert.equal(captionAt(cues, 3663.5),'')
  assert.deepEqual(await readSubtitles(new File([Buffer.from(srt,'utf16le')], 'sample.srt')), cues)
})

test('WebVTT with IDs, mixed time formats, styles, bad blocks and overlapping dialogue', () => {
  const cues = parseSubtitles('WEBVTT\n\nNOTE generated sample\n\nSTYLE\n::cue { color: yellow; }\n\nlater\n00:02.50 --> 00:03.000 align:start\nsecond\n\n00:00:00.4 --> 00:04.0\n<v Mira>first\n\n01:20.99 --> 00:01.50\nbad\n\n00:70:60.0 --> 02:03:00.7\nno')
  assert.equal(cues.length, 2)
  assert.equal(captionAt(cues, 2.5), 'first\nsecond')
  assert.equal(captionAt(cues, 3.5), 'first')
  assert.equal(captionAt(cues, 0.5), 'first')
  assert.equal(captionAt(cues, 4), '')
  assert.equal(cueFrame(cues, 2).nextChange, 2.5)
  assert.equal(cueFrame(cues, 2.8).nextChange, 3)
  assert.equal(cueFrame(cues, 3).nextChange, 4)
  assert.equal(cueFrame(cues, 4).nextChange, Infinity)
})

test('plain-text rendering handles pasted tags and rejects unusable input', async () => {
  assert.equal(captionAt(parseSubtitles('00:00.000 --> 01:02.000\n<img src=x>Hi<br>&#x1F44B;'),.25), 'Hi\n👋')
  assert.equal(esc('"<tag>&'), '&quot;&lt;tag&gt;&amp;')
  await assert.rejects(() => readSubtitles(new File(['bad data'],'invalid.vtt')), /No timed captions/)
  await assert.rejects(() => readSubtitles({ size:11 * 1024 * 1024 }), /10 MB/)
})

test('episode selection crosses seasons, completes without exceeding the finale, and resumes per episode', () => {
  const t = {id:1,type:'tv',title:'Test',genre:'Test',summary:'Test',episodes:Array.from({length:8},(_,i)=>({
    season:i<4 ? 1 : 2, number:1+i%4, title:'Episode '+(i+1)
  }))}
  assert.deepEqual(seasons(t), [1,2])
  assert.equal(nextEpisode(t,t.episodes.at(-1)),undefined)
  assert.equal(nextEpisode(t,t.episodes[3]),t.episodes[4])
  setPosition(t,t.episodes[2],7,20)
  setPosition(t,t.episodes[3],20,20,true)
  assert.equal(resumeEpisode(t),t.episodes[4])
  assert.equal(inProgress(t).elapsed,0)
  assert.equal(getPosition(t,t.episodes[2]).elapsed,7)
  setPosition(t,t.episodes.at(-1),20,20,true)
  assert.equal(inProgress(t),undefined)
  forget(t)
  assert.equal(getPosition(t,t.episodes[2]),undefined)
  assert.equal(nextEpisode({type:'movie',id:1}),undefined)
})

test('local files sort numerically, match subtitles, preserve real names, and merge repeated selections', () => {
  const media = name => new File(['test'],name,{type:'video/mp4'})
  const files = [media('Show.S02E01.First.mp4'),media('Show.S01E10.End.mp4'),media('Show.1x2.Two.mkv'),media('One Film (2026).mp4')]
  const sub = new File(['test'],'Show.S02E01.First.en.srt')
  const titles = []
  const {added} = importFiles([...files,sub],titles)
  assert.equal(added.length,2)
  assert.deepEqual(titles[0].episodes.map(ep=>ep.number),[2,10,1])
  assert.equal(subtitleFiles.get(positionKey(titles[0],titles[0].episodes[2])),sub)
  assert.equal(titles[1].title,'One Film (2026)')
  importFiles(files,titles)
  assert.equal(titles.length,2)
  assert.equal(titles[0].episodes.length,3)
  assert.equal(parseFileName('Blue 1080p.mov').number,undefined)
  assert.deepEqual(parseFileName('Wild.Seas.S2E7 - High Tide.webm'),{title:'Wild Seas',season:2,number:7,episode:'High Tide'})
})

test('TMDB identity and viewing history are scoped to type and episode', () => {
  const film={id:55,type:'movie',title:'Film'}, series={id:55,type:'tv',title:'Show'}
  const ep={season:2,number:14}
  assert.notEqual(titleKey(film),titleKey(series))
  assert.equal(positionKey(film),'movie:55')
  assert.equal(positionKey(series,ep),'tv:55:2:14')
  setPosition(film,undefined,1,40)
  setPosition(series,ep,2,40)
  assert.equal(inProgress(film).elapsed,1)
  assert.equal(resumeEpisode(series).number,14)
  forget(series)
  assert.equal(getPosition(series,ep),undefined)
  assert.equal(inProgress(film).elapsed,1)
  assert.equal(tmdb('/x.jpg','w342'),'https://image.tmdb.org/t/p/w342/x.jpg')
  assert.equal(tmdb('javascript:alert(1)','w342'),'')
})

test('hours do not wrap and slider values are spoken', () => {
  assert.equal(clock(7268.9),'2:01:08')
  assert.equal(clock(-1),'0:00')
  assert.equal(spoken(243),'4 minutes, 3 seconds')
  assert.equal(spoken(0),'0 seconds')
})
