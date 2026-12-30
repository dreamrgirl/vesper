import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolution } from '../src/api.ts'
import { streamTitle } from '../src/stream-link.ts'

test('signed media URLs preserve the query, use only the path for format and keep titles private', () => {
  for (const [ext,kind,label] of [['M3U8','hls','HLS stream'],['mpd','dash','DASH stream'],['mp4','file','MP4 video']]) {
    const url = 'https://media.example/private/video.' + ext + '?sig=foo%2Bbar%3D&expires=1&file=other.mp4#t=0'
    const t = streamTitle('  ' + url + '  ')
    assert.deepEqual(t.stream,{url,kind})
    assert.equal(t.title,label)
    assert.equal(t.local,true)
    assert.doesNotMatch(t.id,/private|sig|video/)
  }
  for (const host of ['127.0.0.1','localhost','[::1]'])
    assert.equal(streamTitle('http://' + host + ':8080/test.mp4').stream.kind,'file')
})

test('direct links reject viewers, unsafe schemes, credentials and ambiguous addresses', () => {
  for (const value of [
    '', 'relative.mp4', '//cdn.test/video.mp4', 'data:text/html,demo.mp4', 'blob:https://example.org/movie.mp4',
    'https://viewer.example/movie/123', 'https://viewer.example/play.html?stream=hello.m3u8',
    'https://example.org/movie#x.mp4', 'https://example.org/movie.mp4/p', 'https://example.org/movie.avi',
    'http://media.example/film.mp4', 'https://name:password@media.example/a.mpd',
    'https://media.example\\test.mp4', 'https://cdn.example/a\nb.mp4', 'javascript:alert(1)//.mp4',
  ]) assert.equal(streamTitle(value),undefined,value)
})

test('only the resolver’s explicit, valid alternate URL is eligible for direct catalogue delivery', () => {
  const play_url = 'https://relay.example/normal.m3u8'
  const direct = 'https://cdn.example/signed?token=1%2B2'
  const stream = direct_play_url => resolution({streams:[
    {kind:'hls',key:'main',play_url,url:'https://raw.example/a.m3u8',direct_play_url,original:true},
  ]}).streams[0]
  assert.equal(stream(direct).direct_play_url,direct)
  for (const value of [undefined,play_url,'//a.example','https://viewer.example/movie.html','https://secret@a.example/','javascript:bad']) {
    assert.equal(stream(value).direct_play_url,undefined)
    assert.equal(stream(value).play_url,play_url)
  }
})
