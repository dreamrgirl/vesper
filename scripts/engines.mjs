// Ship pinned modules with the app. Each decoder loads only when its protocol is used.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'

const modules = {
  hls: 'hls.js/dist/hls.min.mjs',
  dash: 'dashjs/dist/modern/esm/dash.mediaplayer.min.js',
}
const licenses = ['hls.js/LICENSE', 'dashjs/LICENSE.md', modules.dash + '.LICENSE.txt']
await mkdir('public/engines', {recursive:true})
for (const [key,path] of Object.entries(modules)) {
  const code = (await readFile('node_modules/' + path,'utf8')).replace(/\n\/\/# sourceMappingURL=[^\n]*$/,'')
  await writeFile('public/engines/' + key + '.bin',gzipSync(code,{level:9}))
}
const notices = await Promise.all(licenses.map(async file => file + '\n\n' + await readFile('node_modules/' + file,'utf8')))
await writeFile('public/engines/LICENSES.txt',notices.join('\n\n'))
