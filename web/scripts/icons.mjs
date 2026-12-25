/** Renders the PWA icons from public/favicon.svg: `npm run icons`. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { launch } from './chrome.mjs'

const file = name => fileURLToPath(new URL(`../public/${name}`, import.meta.url))
const svg = readFileSync(file('favicon.svg'), 'utf8')
// maskable and iOS icons are cropped by the system, so they must fill the square
const square = svg.replace('rx="112"', '').replaceAll(/v90a112 112 0 0 1-112 112H112A112 112 0 0 1 0 400Z/g, 'v202H0Z')
    .replaceAll(/v26a112 112 0 0 1-112 112H112A112 112 0 0 1 0 400Z/g, 'v138H0Z')

const browser = await launch({ width: 512, height: 512 })
const page = await browser.newPage()
for (const [name, size, source] of [
    ['icon-192.png', 192, svg],
    ['icon-512.png', 512, svg],
    ['icon-maskable-512.png', 512, square],
    ['apple-touch-icon.png', 180, square],
]) {
    await page.setViewport({ width: size, height: size })
    await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${source}`)
    await page.screenshot({ path: file(name), omitBackground: true })
}
await browser.close()
