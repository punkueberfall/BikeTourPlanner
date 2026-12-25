/**
 * Drives the running app in headless Chrome the way a user would, fails on any page error, and
 * writes the README images to docs/. Needs routing/serve.ps1 and `npm run preview` (or dev).
 */
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { launch } from './chrome.mjs'

const APP = process.env.APP_URL ?? 'http://localhost:3000'
const out = process.argv[2] ?? fileURLToPath(new URL('../../docs', import.meta.url))
mkdirSync(out, { recursive: true })
// the README shows these; a folder given as argument gets every step
const README = ['planen', 'finden', 'profil', 'statistik', 'mobil']

const browser = await launch()
const problems = []
const context = await browser.createBrowserContext()
const page = await context.newPage()
page.on('pageerror', e => problems.push(`page error: ${e.message}`))
page.on('console', m => m.type() === 'error' && problems.push(`console: ${m.text()} ${m.location().url ?? ''}`))
page.on('response', r => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`))

const shot = async name =>
    (process.argv[2] || README.includes(name)) && page.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 88 })
const click = text =>
    page.evaluate(t => {
        const all = [...document.querySelectorAll('button, a, label')].filter(e => e.offsetParent && e.textContent.includes(t))
        if (!all.length) throw new Error(`"${t}" not found`)
        all[0].click()
    }, text)
const settle = () =>
    page
        .waitForNetworkIdle({ idleTime: 400, timeout: 6_000 })
        .catch(() => {})
        .then(() => new Promise(r => setTimeout(r, 1000)))
const figures = () => page.$$eval('.result .figures dd', d => d.map(e => e.textContent).join(' | '))
const go = async hash => {
    await page.evaluate(h => (location.hash = h), hash)
    await settle()
}

try {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }])
    await page.goto(APP, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.maplibregl-canvas')
    await settle()

    // draw a freehand line
    const box = await (await page.$('.map')).boundingBox()
    const at = (x, y) => [box.x + box.width * x, box.y + box.height * y]
    await page.mouse.move(...at(0.22, 0.62))
    await page.mouse.down()
    for (let i = 1; i <= 40; i++) {
        const s = i / 40
        await page.mouse.move(...at(0.22 + s * 0.6, 0.62 - s * 0.3 + Math.sin(s * 9) * 0.07))
    }
    await page.mouse.up()
    await page.waitForSelector('.dock .hero')
    await settle()
    console.log('drawn:', await figures())
    await shot('planen')
    await page.type('.save input', 'Hügel im Osten')
    await click('Speichern')
    await page.waitForSelector('.toast')
    await page.addStyleTag({ content: '.toasts { display: none !important }' })

    // let the app suggest a gravel loop
    await click('Gravel')
    await click('Strecke finden')
    await click('Strecken suchen')
    await page.waitForSelector('.found button', { timeout: 30_000 })
    await settle()
    console.log('found:', await page.$$eval('.found button', b => b.map(e => e.textContent)))
    await shot('finden')
    await click('Speichern')
    await settle()
    await go('#/strecke')
    await page.hover('.detail .hero svg')
    await shot('profil')
    await page.evaluate(() => document.querySelector('.deep').scrollIntoView())
    await settle()
    await shot('anstiege')

    // more real routes, ridden on different days, so that the statistics have something to show
    await go('#/')
    for (const type of ['Schnell', 'Hügelig', 'Genuss', 'Kriterium']) {
        await click(type)
        await click('Strecken suchen')
        await page.waitForSelector('.found button', { timeout: 30_000 })
        await settle()
        await click('Speichern')
        await settle()
    }
    await page.evaluate(async () => {
        const db = await new Promise(done => (indexedDB.open('bike-tour-planner', 1).onsuccess = e => done(e.target.result)))
        const store = db.transaction('tours', 'readwrite').objectStore('tours')
        const tours = await new Promise(done => (store.getAll().onsuccess = e => done(e.target.result)))
        const year = new Date().getFullYear()
        tours.slice(0, 5).forEach((t, i) => {
            t.rides = [2, 4, 5, 7, 9].slice(i % 3).map((m, k) => `${year - (k === 0 ? 1 : 0)}-0${m}-${10 + i * 3}`)
            store.put(t)
        })
        await new Promise(done => (store.transaction.oncomplete = done))
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await go('#/touren')
    await shot('touren')
    await go('#/statistik')
    await shot('statistik')
    await page.evaluate(() => document.querySelector('.charts').scrollIntoView())
    await settle()
    await shot('statistik-2')

    // dark and mobile
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }])
    await go('#/')
    await shot('planen-dunkel')
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, hasTouch: true, isMobile: true })
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }])
    await settle()
    await go('#/')
    await shot('mobil')
    await page.click('.sheet-bar')
    await settle()
    await shot('mobil-einstellungen')
    await page.click('.sheet-bar')
    for (const [hash, name] of [['#/', 'mobil'], ['#/strecke', 'mobil-profil'], ['#/touren', 'mobil-touren'], ['#/statistik', 'mobil-statistik']]) {
        await go(hash)
        await shot(name)
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
        if (wide > 0) problems.push(`${name}: page is ${wide} px too wide`)
    }
} catch (e) {
    problems.push(e.stack)
    await shot('fehler')
}
await browser.close()
if (problems.length) {
    console.error([...new Set(problems)].join('\n'))
    process.exit(1)
}
console.log('no errors')
