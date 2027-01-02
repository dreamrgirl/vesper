// Exercise the Render entrypoint with two synthetic providers and a finite
// test segment. All requests in this test stay on the loopback interface.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import WebSocket from 'ws';
import { createSession } from './dash.mjs';

test('one port serves rooms, early resolution and shared streaming to eight HTTP clients', { timeout: 12_000 }, async t => {
  Object.assign(process.env, {
    PORT:'0', RENDER:'true', WARMUP:'0', VIDCORE:'0', SLOW_PROVIDERS:'1', SUBS_ONLINE:'0', PROVIDER_BUDGET_MS:'3000',
  });
  const tail = Promise.withResolvers(), slow = Promise.withResolvers();
  let requests = 0, fastCount = 0, slowCount = 0;
  const upstream = createServer(async (req,res) => {
    if (req.url === '/audio.mpd') {
      res.writeHead(200, {'content-type':'application/octet-stream'});
      return res.end('<MPD><Period><AdaptationSet contentType="video"><Representation width="1280" height="720"/></AdaptationSet>' +
        '<AdaptationSet lang="eng" contentType="audio"/><AdaptationSet lang="kor" contentType="audio"/>' +
        '<AdaptationSet lang="de" contentType="text"/></Period></MPD>');
    }
    if (req.url === '/audio.m3u8') {
      res.writeHead(200, {'content-type':'application/vnd.apple.mpegurl'});
      return res.end('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="sound",LANGUAGE="hi",NAME="Hindi"\n' +
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="sound",LANGUAGE="en-US",NAME="English"\n' +
        '#EXT-X-STREAM-INF:BANDWIDTH=4600000,RESOLUTION=1920x1080,AUDIO="sound"\nmain.m3u8\n');
    }
    if (req.url === '/mixed.m3u8' || req.url === '/low.m3u8') {
      res.writeHead(200, {'content-type':'application/vnd.apple.mpegurl'});
      const base = '#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=640x360,BANDWIDTH=500000\nsd.m3u8\n';
      const high = '#EXT-X-STREAM-INF:RESOLUTION=1920x800,BANDWIDTH=4000000\nwide.m3u8?token=a%2Bb\n' +
        '#EXT-X-STREAM-INF:RESOLUTION=1920x1080,BANDWIDTH=6000000\nhd.m3u8\n';
      return res.end(req.url === '/mixed.m3u8' ? base+high : base);
    }
    if (req.url === '/test.m3u8') {
      res.writeHead(200, {'content-type':'application/vnd.apple.mpegurl'});
      return res.end('#EXTM3U\n#EXTINF:2.0,\npart.ts\n#EXT-X-ENDLIST\n');
    }
    if (req.url !== '/part.ts') return res.writeHead(404).end();
    requests++;
    if (req.headers.range) {
      return res.writeHead(206, {'content-range':'bytes 1-2/6','content-length':'2'}).end('bc');
    }
    res.writeHead(200, {'content-length':'6','content-type':'video/mp2t'});
    res.write('abc');
    await tail.promise;
    res.end('def');
  });
  upstream.listen(0,'127.0.0.1');
  await once(upstream,'listening');
  t.after(() => {
    slow.resolve();
    tail.resolve();
    upstream.close();
    upstream.closeAllConnections();
  });
  const video = 'http://127.0.0.1:' + upstream.address().port;
  const { providers } = await import('./providers/index.mjs');
  providers.splice(0,providers.length,{
    id:'fast',resolve:async () => {
      fastCount++;
      return {streams:[{kind:'hls',language_code:'en',height:360,url:video+'/test.m3u8'}]};
    },
  },{
    id:'slow',resolve:async () => {
      slowCount++;
      await slow.promise;
      return {streams:[{kind:'file',language_code:'en',height:720,url:video+'/alt.mp4'}]};
    },
  });
  const { slowProviders } = await import('./providers/slow.mjs');
  assert.deepEqual(slowProviders.map(p=>p.id),
    ['imovies','cinejoy','movy','kaizoku','vidfast','videasy','vixsrc','vidspark','rivestream']);
  const gates = slowProviders.map(()=>Promise.withResolvers());
  const hits = slowProviders.map(()=>0);
  t.after(()=>gates.forEach(g=>g.resolve()));
  for (const [i,p] of slowProviders.entries()) {
    p.resolve = async ctx => {
      if (ctx.tmdbId === '102') {
        if (i === 0) return {streams:[],issue:'http_403'};
        if (i === 1) return {streams:[],issue:'https://private.invalid/path?token=secret'};
        if (i === 2) return {streams:[],issue:'timeout'};
        if (i === 3) return {streams:[],issue:'verification_error'};
        if (i === 6) return {streams:[],issue:'http_429'};
        return {streams:[]};
      }
      if (ctx.tmdbId !== '101') return {streams:[]};
      hits[i]++;
      await gates[i].promise;
      if (i === 1) throw Error('Temporary provider failure');
      if (i === 3 || i >= 7) return {streams:[]};
      if (i === 5) return {streams:[],issue:'browser_unavailable'};
      if (i === 6) return {streams:[{key:p.id+':main',provider:p.id,providerName:p.name,server:'main',
        kind:'file',language_code:null,url:video+'/alt.mp4',height:480}]};
      return {streams:[{key:p.id+':main',provider:p.id,providerName:p.name,server:'main',
        kind:i===0?'hls':i===2?'dash':'file',language_code:i===4?'ko':null,
        url:video+(i===0?'/audio.m3u8':i===2?'/audio.mpd':'/alt.mp4'),height:i===4?1080:null}]};
    };
  }
  const { server } = await import('./server.mjs');
  if (!server.listening) await once(server,'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const api = 'http://127.0.0.1:' + server.address().port;
  const ws = new WebSocket(api.replace('http:','ws:')+'/api/party',{ origin:'https://vesper.localhost' });
  t.after(() => ws.terminate());
  await once(ws,'open');
  ws.send(JSON.stringify({op:'create'}));
  const [response] = await once(ws,'message');
  assert.equal(JSON.parse(response).id,0);
  const get = async path => (await fetch(api+path)).json();
  const path = '/api/resolve?tmdb=12&type=movie&orig=en';
  const eight = () => Array.from({length:8});
  const early = await Promise.all(eight().map(()=>get(path)));
  assert.deepEqual([fastCount,slowCount],[1,1]);
  assert.ok(early.every(r => r.partial && r.wait_for_providers && r.streams.length === 1));
  const nativePath = early[0].streams[0].hd_play_url;
  assert.equal(nativePath,early[0].streams[0].play_url+'&min_hd=1');
  const native = new URL(nativePath,api);
  native.searchParams.set('url',video+'/mixed.m3u8');
  const hd = await fetch(native);
  assert.equal(hd.status,200);
  const text = await hd.text();
  assert.doesNotMatch(text,/640x360|sd\.m3u8/);
  assert.match(text,/1920x800/);
  assert.match(text,/1920x1080/);
  const children = text.split('\n').filter(l=>l.startsWith('/api/proxy?')).map(l=>new URL(l,api).searchParams.get('url'));
  assert.deepEqual(children,[video+'/wide.m3u8?token=a%2Bb',video+'/hd.m3u8']);
  native.searchParams.set('url',video+'/low.m3u8');
  assert.equal((await fetch(native)).status,406);
  native.searchParams.delete('min_hd');
  assert.match(await (await fetch(native)).text(),/640x360/);
  const manifests = await Promise.all(early.map(async r => (await fetch(api+r.streams[0].play_url)).text()));
  const segments = manifests.map(m => m.split('\n').find(line=>line.startsWith('/api/proxy?')));
  assert.ok(segments.every(path=>path && path.includes('&pl=')));
  const bodies = await Promise.all(segments.map(async path => (await fetch(api+path)).body.getReader()));
  for (const reader of bodies) assert.equal(Buffer.from((await reader.read()).value).toString(),'abc');
  assert.equal(requests,1);
  tail.resolve();
  for (const reader of bodies) assert.equal(Buffer.from((await reader.read()).value).toString(),'def');
  const range = await fetch(api+segments[0],{headers:{Range:'bytes=1-2'}});
  assert.equal(range.status,206);
  assert.equal(range.headers.get('content-range'),'bytes 1-2/6');
  assert.equal(await range.text(),'bc');
  assert.equal(requests,2);
  const pending = Promise.all(eight().map(()=>get(path+'&complete=1')));
  slow.resolve();
  const complete = await pending;
  assert.ok(complete.every(r => !r.partial && r.streams.length === 2));
  assert.deepEqual([fastCount,slowCount],[1,1]);
  const health = await get('/api/health');
  assert.equal(health.playback.nativeHdPlaylists,true);
  assert.equal(Object.hasOwn(health,'viewers'),false);
  for (const method of ['OPTIONS','GET']) {
    const res = await fetch(api+'/api/owner/viewers',{method,headers:{origin:'https://dreamrgirl.github.io'}});
    assert.equal(res.status,404);
    assert.equal(res.headers.get('access-control-allow-origin'),null);
    assert.equal(await res.text(),'');
  }
  assert.equal(health.parties.rooms,1);
  assert.equal(health.prefetch.joined,7);
  assert.ok(!JSON.stringify(health).includes(JSON.parse(response).code));
  // Both providers return misleading summaries. Inspect only the manifests,
  // expose all spoken tracks and rank the lower-resolution original first.
  providers.splice(0,providers.length,{
    id:'mirror',resolve:async()=>({streams:[
      {kind:'hls',key:'a',language_code:'ko',url:video+'/audio.m3u8'},
      {kind:'dash',key:'b',url:createSession(video+'/audio.mpd').url},
    ]}),
  });
  const result = await get('/api/resolve?tmdb=98&type=movie&orig=ko&complete=1');
  assert.equal(result.original_language,'ko');
  assert.deepEqual(result.streams.map(s=>[s.kind,s.language_code,s.original,s.height]),[
    ['dash','ko',true,720],['hls','hi',false,1080],['hls','en',false,1080],['dash','en',false,720],
  ]);
  assert.equal(new Set(result.streams.map(s=>s.key)).size,4);
  assert.equal(result.streams[0].play_url,result.streams[3].play_url);
  assert.equal(result.streams[1].play_url,result.streams[2].play_url);
  assert.equal(health.playback.originalAudio,true);
  assert.equal(requests,2);
  assert.equal(health.playback.providerUpdates,true);
  assert.equal(health.playback.providerDiagnostics,true);
  const all = (await get('/api/providers')).providers.filter(p=>p.background).map(p=>p.name);
  assert.deepEqual(all,['iMovies','Cinejoy','Movy','Kaizoku','VidFast','Videasy','VixSrc','VidSpark','RiveStream']);
  providers.splice(0,providers.length,{id:'empty',resolve:async()=>({streams:[]})});
  const watch = '/api/resolve?tmdb=101&type=movie&orig=ko&complete=1';
  // Empty fast results still start the shared background checks.
  const batch = await Promise.all(eight().map(()=>get(watch)));
  assert.ok(batch.every(r=>r.streams.length===0 && r.source_status.checked===0));
  assert.deepEqual(batch[0].source_status.pending,all);
  const waiting = Promise.all(eight().map(()=>get(watch+'&after=0')));
  gates[0].resolve();
  const first = await waiting;
  assert.ok(first.every(r=>r.source_status.checked===1 && r.streams.length===2 &&
    r.streams.every(s=>s.play_url.startsWith('/api/proxy?') && s.hd_play_url && !s.url && !s.original)));
  for (const [index,gate] of gates.entries()) {
    if (!index) continue;
    const poll = get(watch+'&after='+index);
    gate.resolve();
    const changed = await poll;
    assert.equal(changed.source_status.checked,index+1);
    if (index===2) {
      const orig = changed.streams.find(s=>s.original);
      assert.equal(orig.providerName,'Movy');
      assert.equal(orig.language_code,'ko');
      assert.ok(orig.play_url.startsWith('/dash/'));
    }
    if (index===4) assert.equal(changed.streams[0].height,1080);
  }
  const done = await get(watch);
  assert.equal(done.streams[0].providerName,'VidFast');
  assert.deepEqual(done.source_status,{checked:9,pending:[],
    unavailable:['Cinejoy','Kaizoku','Videasy','VidSpark','RiveStream'],
    issues:{Cinejoy:'player_error',Videasy:'browser_unavailable'}});
  assert.deepEqual(hits,Array(9).fill(1));
  const denied = watch.replace('tmdb=101','tmdb=102');
  await get(denied);
  for (let i=0;i<9;i++) {
    const progress = await get(denied+'&after='+i);
    assert.equal(progress.source_status.issues.iMovies,'http_403');
    assert.ok(!JSON.stringify(progress).includes('secret'));
  }
  assert.deepEqual((await get(denied)).source_status.issues,{iMovies:'http_403',Movy:'timeout',Kaizoku:'verification_error',VixSrc:'http_429'});
  assert.deepEqual(hits,Array(9).fill(1));
  assert.deepEqual((await get(watch+'&after=9')).streams,[]);
  assert.equal((await fetch(api+watch+'&after=-1')).status,400);
  // Anime browsing asks TMDB for Japanese animation only; the stub never leaves the machine.
  const realFetch = globalThis.fetch, asked = [];
  globalThis.fetch = async (input,init) => {
    const u = new URL(input instanceof Request ? input.url : input);
    if (u.hostname !== 'api.themoviedb.org') return realFetch(input,init);
    asked.push(u);
    const tv = u.pathname.endsWith('/tv');
    return Response.json({total_pages:900,results:[tv
      ? {id:7,name:'Mock Anime',first_air_date:'2020-04-01',original_language:'ja',vote_average:8.04}
      : {id:8,title:'Mock Anime Film',release_date:'2021-07-02',original_language:'ja',vote_average:7.5}]});
  };
  try {
    const tvPage = await get('/api/anime?type=tv&page=2');
    assert.deepEqual([tvPage.page,tvPage.pages],[2,500]);
    assert.deepEqual(tvPage.items.map(i=>[i.id,i.type,i.title,i.year,i.original_language]),[[7,'tv','Mock Anime','2020','ja']]);
    const film = await get('/api/anime?type=movie');
    assert.deepEqual(film.items.map(i=>[i.id,i.type,i.title]),[[8,'movie','Mock Anime Film']]);
    assert.equal((await get('/api/anime?type=bogus')).items[0].type,'movie');
    assert.deepEqual(asked.map(u=>u.pathname),['/3/discover/tv','/3/discover/movie']);
    for (const u of asked) {
      const q = Object.fromEntries(u.searchParams);
      assert.equal(q.with_genres,'16');
      assert.equal(q.with_original_language,'ja');
      assert.equal(q.include_adult,'false');
      assert.equal(q.sort_by,'popularity.desc');
    }
    assert.equal(asked[0].searchParams.get('page'),'2');
    assert.equal(asked[1].searchParams.get('page'),'1');
    for (const page of ['0','501','x']) assert.equal((await fetch(api+'/api/anime?page='+page)).status,400);
    await get('/api/browse?type=tv');
    const plain = asked.at(-1).searchParams;
    assert.equal(plain.has('with_genres'),false);
    assert.equal(plain.get('vote_count.gte'),'50');
    assert.equal(asked.length,3);
  } finally { globalThis.fetch = realFetch; }
  ws.send(JSON.stringify({op:'leave'}));
  await once(ws,'close');
});

test('a refused page never reaches playback controls and the browser slot is released', async () => {
  const { makeProvider } = await import('./providers/embedpage.mjs');
  const events = [];
  let response;
  const provider = makeProvider({id:'test', name:'Test', page:()=> 'https://test.invalid/'}, async () => ({
    newPage: async () => ({
      route() {}, on() {},
      goto() { events.push('navigate'); return response(); },
      waitForTimeout() { events.push('wait'); },
      evaluate() { events.push('interact'); },
    }),
    close:async()=>{events.push('close');},
  }));
  for (const status of [401,403,429,503]) {
    response = () => ({ ok:()=>false, status:()=>status });
    assert.deepEqual(await provider.resolve({}),{streams:[], issue:'http_'+status});
  }
  response = () => { throw Object.assign(Error('private'),{name:'TimeoutError'}); };
  assert.deepEqual(await provider.resolve({}),{streams:[],issue:'timeout'});
  response = () => { throw Error('private'); };
  assert.deepEqual(await provider.resolve({}),{streams:[],issue:'navigation_failed'});
  assert.deepEqual(events,Array.from({length:6},()=>['navigate','close']).flat());
});
