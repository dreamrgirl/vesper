import { strict as assert } from 'node:assert'
import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'

const read = file => readFile(join('dist',file))
const html = await readFile('release/Vesper.html','utf8')
const exe = await readFile('release/Vesper.exe')
const loader = await readFile('release/WebView2Loader.dll')
assert.equal(exe.subarray(0,2).toString(),'MZ')
assert.equal(loader.subarray(0,2).toString(),'MZ')
assert(exe.equals(await readFile('desktop/Vesper.exe')))
assert(loader.equals(await readFile('desktop/WebView2Loader.dll')))
const modules = JSON.parse(html.match(/<script type="application\/json" id="engines">([^<]+)<\/script>/)[1])
for (const [key,file] of [['hls','hls.js/dist/hls.min.mjs'],['dash','dashjs/dist/modern/esm/dash.mediaplayer.min.js']]) {
  const module = await read('engines/'+key+'.bin')
  assert(Buffer.from(modules[key],'base64').equals(module))
  const original = await readFile('node_modules/'+file,'utf8')
  assert.equal(gunzipSync(module).toString(),original.replace(/\n\/\/# sourceMappingURL=[^\n]*$/,''))
}
assert(html.includes((await read('sans.woff2')).toString('base64')))
assert(!/<script[^>]*\bsrc=|<link[^>]+rel="stylesheet"/i.test(html))
assert(!/redline|preview\.webm|class="sample"/i.test(html))
let count = 0
for (const file of await readdir('dist',{recursive:true})) {
  if (!(await stat(join('dist',file))).isFile()) continue
  const body = await read(file)
  assert(exe.includes(body),'Missing embedded file '+file)
  if (file.endsWith('.js')) assert(html.includes(body.toString().replace(/<\/script/gi,'<\\/script')))
  assert(!/\.(webm|mp4|webp)$/i.test(file))
  count++
}
console.log(count,'embedded files verified. Both protocols match the installed packages.')
for (const name of ['Vesper.html','Vesper.exe','WebView2Loader.dll','Vesper-Windows-x64.zip']) {
  const body = await readFile('release/'+name)
  console.log(name,body.length,'bytes',createHash('sha256').update(body).digest('hex'))
}
