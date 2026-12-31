// Turn Vite's relative production build into a single HTML document.
// The Rust app reads the unmodified, cacheable files in dist instead.
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const read = (path, encoding = 'utf8') => readFile(join('dist', path), encoding)
const embedded = {
  hls: await read('engines/hls.bin','base64'),
  dash: await read('engines/dash.bin','base64'),
}
const font = 'data:font/woff2;base64,' + await read('sans.woff2','base64')

let html = await read('index.html')
// Home Screen metadata references hosted files that do not accompany the portable player.
html = html.replace(/<link rel="(?:manifest|apple-touch-icon)"[^>]*>/g, '')
const script = /<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/
const style = /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"[^>]*>/
if (!script.test(html) || !style.test(html)) throw Error('Unexpected Vite build structure')
const js = await read(html.match(script)[1])
const css = (await read(html.match(style)[1])).replace(/(?:\.\.\/|\.\/|\/)?sans\.woff2/g, font)
html = html.replace(style, () => '<style>' + css + '</style>')
  .replace(script, '')
  .replace('</body>', () => '<script type="application/json" id="engines">' + JSON.stringify(embedded) + '</script>' +
    '<script type="module">' + js.replace(/<\/script/gi, '<\\/script') + '</script></body>')
const license = await read('OFL.txt') + '\n\n' + await read('engines/LICENSES.txt')
html = html.replace('</html>', () => '<!-- DM Sans, hls.js and dash.js licenses\n' + license.replaceAll('--','—') + '\n-->\n</html>')
await mkdir('release', { recursive: true })
await writeFile('release/Vesper.html', html)
console.log('Standalone Vesper.html', Math.round(Buffer.byteLength(html) / 1024), 'KiB')
