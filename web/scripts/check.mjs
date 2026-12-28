/** Checks what unit tests cannot: offline start, GPX export and import, undo, touch drawing. Same needs as screenshots.mjs. */
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from './chrome.mjs'

const APP = process.env.APP_URL ?? 'http://localhost:3000'
const dir = mkdtempSync(join(tmpdir(), 'biketour-'))
const browser = await launch()
const page = await browser.newPage()
const errors = []
page.on('pageerror', e => errors.push(e.message))
const wait = ms => new Promise(r => setTimeout(r, ms))
const click = text =>
    page.evaluate(t => {
        const e = [...document.querySelectorAll('button, a')].find(x => x.offsetParent && x.textContent.includes(t))
        if (!e) throw new Error(`"${t}" not found`)
        e.click()
    }, text)
const text = selector => page.$eval(selector, e => e.textContent)
const ready = () => page.waitForFunction(() => document.querySelector('.result:not(.stale) .figures'), { timeout: 10_000 })
const zoomOut = async steps => {
    for (let i = 0; i < steps; i++) {
        // moveend persists the viewport. Wait for each zoom to finish before the next click.
        const before = await page.evaluate(() => JSON.parse(localStorage['guest:viewport']).zoom)
        await page.click('.maplibregl-ctrl-zoom-out')
        await page.waitForFunction(z => JSON.parse(localStorage['guest:viewport']).zoom < z, {}, before)
    }
}
const ok = name => console.log(`ok  ${name}`)

try {
    const cdp = await page.createCDPSession()
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir })
    await page.goto(APP)
    await page.waitForSelector('.maplibregl-canvas')
    await wait(1500)

    const box = await (await page.$('.map')).boundingBox()
    const at = (x, y) => [box.x + box.width * x, box.y + box.height * y]
    await page.mouse.click(...at(0.4, 0.5))
    await page.mouse.click(...at(0.6, 0.6))
    await ready()
    const first = await text('.result .figures dd')
    ok(`two taps make a route: ${first}`)

    await page.mouse.click(...at(0.75, 0.4))
    await page.waitForFunction(f => document.querySelector('.result:not(.stale) .figures dd')?.textContent !== f, {}, first)
    await page.keyboard.down('Control')
    await page.keyboard.press('z')
    await page.keyboard.up('Control')
    await page.waitForFunction(f => document.querySelector('.result:not(.stale) .figures dd')?.textContent === f, {}, first)
    ok('Ctrl+Z restores the previous route')

    const strokes = () => page.evaluate(() => JSON.parse(localStorage['guest:draft']).strokes)
    const undo = () => page.$eval('.icon-row button', b => b.click())
    const before = await strokes()
    await page.mouse.click(...at(0.75, 0.4))
    await page.mouse.click(...at(0.6, 0.6))
    assert.deepEqual((await strokes()).length, 2)
    assert.deepEqual((await strokes())[0], before[0])
    await undo()
    ok('tapping a point removes it, undo brings it back')
    await page.mouse.move(...at(0.6, 0.6))
    await page.mouse.down()
    await page.mouse.move(...at(0.6, 0.7), { steps: 6 })
    await page.mouse.up()
    const moved = await strokes()
    assert.equal(moved.length, 3)
    assert.notDeepEqual(moved[1], before[1])
    assert.deepEqual(moved[0], before[0])
    await click('Zurück zum Start')
    await page.mouse.move(...at(0.4, 0.5))
    await page.mouse.down()
    await page.mouse.move(...at(0.35, 0.45), { steps: 6 })
    await page.mouse.up()
    const loop = await strokes()
    assert.equal(loop.length, 4)
    assert.deepEqual(loop[3], loop[0])
    assert.notDeepEqual(loop[0], before[0])
    ok('dragging moves a point, and a loop stays closed')
    await wait(800)
    if (process.argv[2]) await page.screenshot({ path: process.argv[2] })
    for (let i = 0; i < 4; i++) await undo()
    assert.deepEqual(await strokes(), before)
    await ready()

    const middle = async selector => {
        const b = await (await page.$(selector)).boundingBox()
        return [b.x + b.width / 2, b.y + b.height / 2]
    }
    // zoomed in, the pins sit on the road, visibly away from where the user tapped
    await click('Leeren')
    for (let i = 0; i < 4; i++) {
        await page.click('.maplibregl-ctrl-zoom-in')
        await wait(500)
    }
    const spots = [at(0.5, 0.15), at(0.45, 0.4)]
    for (const spot of spots) await page.mouse.click(...spot)
    await ready()
    const pins = [await middle('.pin-start'), await middle('.pin-finish')]
    const away = pins.map((p, i) => Math.round(Math.hypot(p[0] - spots[i][0], p[1] - spots[i][1])))
    assert.ok(away[1] > 12, 'the finish pin must be out of reach of the tapped spot')
    await page.mouse.click(...pins[1])
    assert.equal((await strokes()).length, 1)
    await undo()
    await ready()
    await page.mouse.click(...(await middle('.pin-start')))
    assert.equal((await strokes()).length, 1)
    ok(`start and finish pins can be removed, ${away.join(' and ')} px from the tapped spots`)

    await click('Leeren')
    await page.mouse.move(...at(0.3, 0.5))
    await page.mouse.down()
    await page.mouse.move(...at(0.6, 0.6), { steps: 12 })
    await page.mouse.up()
    await ready()
    await page.mouse.click(...(await middle('.pin-finish')))
    assert.equal((await strokes()).length, 0)
    await click('Rückgängig')
    assert.equal((await strokes()).length, 1)
    ok('tapping the end of a drawn line removes the line, with undo')
    await click('Leeren')
    await zoomOut(4)
    await page.mouse.click(...at(0.4, 0.5))
    await page.mouse.click(...at(0.6, 0.6))
    await ready()

    const names = () => page.$$eval('.points li', l => l.map(e => e.textContent))
    await page.mouse.click(...at(0.5, 0.4))
    await page.waitForFunction(() => JSON.parse(localStorage['guest:draft']).route?.stops?.length === 3)
    const rows = await names()
    assert.equal(rows.length, 3)
    await page.click('.points li:nth-child(3) button[aria-label*="entfernen"]')
    await page.waitForFunction(() => JSON.parse(localStorage['guest:draft']).route?.stops?.length === 2)
    assert.equal((await names()).length, 2)
    ok(`point list, with removing: ${rows.join(' / ')}`)

    for (const ways of ['side', 'bike', 'bikeonly', 'quiet']) {
        await page.select('.ways select', ways)
        await page.waitForFunction(w => JSON.parse(localStorage['guest:draft']).ways === w && JSON.parse(localStorage['guest:draft']).route, {}, ways)
        console.log(`    ${ways}: ${await text('.result .figures dd')}, ${await text('.ways-note')}`)
    }
    ok('way preferences change the route')

    await click('Strecke finden')
    const [lower, upper] = await page.$$('.dual input')
    await upper.focus()
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
    await lower.focus()
    for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight')
    assert.equal(await text('.range output'), '65 bis 70 km')
    // the mouse has to reach both thumbs
    const track = await (await page.$('.dual')).boundingBox()
    const thumb = v => track.x + 12 + ((v - 10) / 140) * (track.width - 24)
    await page.mouse.move(thumb(65) - 6, track.y + track.height / 2)
    await page.mouse.down()
    await page.mouse.move(thumb(40), track.y + track.height / 2, { steps: 5 })
    await page.mouse.up()
    assert.equal(await text('.range output'), '40 bis 70 km')
    await click('Strecken suchen')
    await click('Selbst zeichnen')
    await click('Leeren')
    await page.mouse.click(...at(0.4, 0.5))
    await page.mouse.click(...at(0.6, 0.6))
    const own = await strokes()
    await click('Strecke finden')
    assert.equal(await page.$('.progress, progress'), null)
    await wait(4000)
    assert.deepEqual(await strokes(), own)
    ok('drawing stops a running search')
    await click('Strecken suchen')
    await page.waitForSelector('.found button', { timeout: 20_000 })
    const lengths = await page.$$eval('.found span:not(.dim)', l => l.map(e => parseFloat(e.textContent.replace(',', '.'))).filter(Boolean))
    assert.ok(lengths.length && lengths.every(v => v >= 40 && v <= 70), lengths.join())
    ok(`limits by keyboard and mouse, found ${lengths.join(', ')} km`)
    if (process.argv[2]) await page.screenshot({ path: process.argv[2].replace('.png', '-suche.png') })
    await click('Selbst zeichnen')
    await click('Leeren')
    await page.mouse.click(...at(0.4, 0.5))
    await page.mouse.click(...at(0.6, 0.6))
    await ready()

    // buttons of a searched place are not taps on the map
    await page.setRequestInterception(true)
    const photon = r =>
        r.url().includes('photon')
            ? r.respond({
                  headers: { 'Access-Control-Allow-Origin': '*' },
                  contentType: 'application/json',
                  body: JSON.stringify({
                      features: [
                          { geometry: { coordinates: [15.4395, 47.0707] }, properties: { name: 'Testort', osm_id: 1 } },
                      ],
                  }),
              })
            : r.continue()
    page.on('request', photon)
    const count = (await strokes()).length
    await page.type('input[placeholder^="Ort oder Pass"]', 'Testort')
    await page.waitForFunction(() =>
        [...document.querySelectorAll('button, [role=option]')].some(e => e.offsetParent && e.textContent.includes('Testort')),
    )
    await page.keyboard.press('Enter')
    await page.waitForSelector('.pin-place-add')
    await wait(1200)
    await page.click('.pin-place-add')
    await wait(300)
    assert.equal((await strokes()).length, count + 1)
    page.off('request', photon)
    await page.setRequestInterception(false)
    await undo()
    await ready()
    ok('the button of a searched place adds one point')

    // the map stays where it is while another page covers it
    const go = async (hash, selector) => {
        await page.evaluate(h => (location.hash = h), hash)
        await page.waitForSelector(selector, { visible: true })
        await wait(1200)
    }
    const pinBefore = await middle('.pin-start')
    await go('#/touren', '.empty, .tour')
    await go('#/', '.maplibregl-canvas')
    const pinAfter = await middle('.pin-start')
    assert.ok(Math.hypot(pinAfter[0] - pinBefore[0], pinAfter[1] - pinBefore[1]) < 2, `${pinBefore} -> ${pinAfter}`)
    ok('the map does not move when coming back from another page')

    await page.click('.menu summary')
    await click('GPX')
    await wait(1000)
    const file = readdirSync(dir).find(f => f.endsWith('.gpx'))
    const gpx = readFileSync(join(dir, file), 'utf8')
    assert.match(gpx, /<trkpt lat="4\d\.\d+" lon="1\d\.\d+">\s*<ele>/)
    ok(`GPX export: ${file}, ${gpx.match(/<trkpt/g).length} points`)

    // plain HTTP on a NAS has no crypto.randomUUID
    await page.evaluate(() => (crypto.randomUUID = undefined))
    await click('Speichern')
    await page.waitForSelector('.toast')
    await page.evaluate(() => (location.hash = '#/touren'))
    await page.waitForSelector('.tour')
    await go('#/', '.maplibregl-canvas')
    await zoomOut(3)
    const spread = async () => {
        const [a, b] = [await middle('.pin-start'), await middle('.pin-finish')]
        return Math.hypot(a[0] - b[0], a[1] - b[1])
    }
    // A suggested route and the preceding place search leave a variable camera zoom.
    // Establish a distant starting view before testing that reopening fits the route.
    for (let i = 0; i < 3 && (await spread()) > 140; i++) await zoomOut(1)
    const small = await spread()
    assert.ok(small > 0 && small <= 140, `Could not establish zoomed-out view: ${small}`)
    await go('#/touren', '.tour')
    await click('Karte')
    await page.waitForSelector('.maplibregl-canvas', { visible: true })
    await wait(2000)
    const opened = await spread()
    assert.ok(opened > 250 && opened > small * 3, `${small} -> ${opened}`)
    ok(`an opened tour fills the map: ${Math.round(small)} -> ${Math.round(opened)} px between the pins`)
    await go('#/touren', '.tour')
    // a recording with timestamps counts as a ride
    let minute = 0
    const ride = gpx.replace(/<\/ele>/g, () => `</ele><time>${new Date(Date.UTC(2026, 5, 1, 8, minute++ / 10)).toISOString()}</time>`)
    writeFileSync(join(dir, 'ride.gpx'), ride)
    await (await page.$('input[type=file]')).uploadFile(join(dir, 'ride.gpx'))
    await page.waitForFunction(() => document.querySelectorAll('.tour').length === 2)
    assert.equal(await page.$$eval('.rides li', l => l.length), 1)
    ok('GPX import with timestamps becomes a ridden tour')

    await page.click('.tour .button.icon[title="Löschen"]')
    await page.waitForFunction(() => document.querySelectorAll('.tour').length === 1)
    await click('Rückgängig')
    await page.waitForFunction(() => document.querySelectorAll('.tour').length === 2)
    ok('delete can be undone')

    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.reload()
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    const worker = await browser.waitForTarget(t => t.type() === 'service_worker')
    await (await worker.createCDPSession()).send('Network.enable').catch(() => {})
    await page.setOfflineMode(true)
    await page.reload()
    await page.waitForSelector('.tour')
    assert.equal(await page.$$eval('.tour', t => t.length), 2)
    await page.evaluate(() => (location.hash = '#/statistik'))
    await page.waitForSelector('.columns')
    await page.evaluate(() => (location.hash = '#/'))
    await page.waitForSelector('.result .figures')
    ok('offline: tours, statistics and the last plan open')
    await page.evaluate(() => document.querySelectorAll('.types input')[1].click())
    await page.waitForSelector('.map-error')
    ok(`offline message: ${await text('.map-error')}`)
    await page.setOfflineMode(false)
    await page.waitForFunction(() => !document.querySelector('.map-error'), { timeout: 12_000 })
    await ready()
    ok('planning continues by itself once the server is back')

    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors')
    const real = installabilityErrors.filter(e => e.errorId !== 'in-incognito')
    assert.deepEqual(real, [])
    ok('installable as an app')

    // an expired login in front of the app answers with a redirect to another site
    const tab = await browser.newPage()
    await tab.setRequestInterception(true)
    const redirect = (r, location) => r.respond({ status: 302, headers: { location } })
    tab.on('request', r => {
        const { pathname } = new URL(r.url())
        if (pathname === '/brouter') redirect(r, 'https://login.invalid/')
        else if (pathname === '/brouter/login') r.respond({ status: 200, contentType: 'text/html', body: 'login page' })
        else r.continue()
    })
    await tab.goto(APP)
    await tab.waitForSelector('.types input')
    await tab.evaluate(() => document.querySelectorAll('.types input')[2].click())
    await tab.waitForFunction(() => document.body.textContent === 'login page')
    await tab.close()
    ok('an expired login leads to the login page')

    // one finger draws, two fingers move the map
    await page.emulate({ viewport: { width: 390, height: 844, isMobile: true, hasTouch: true }, userAgent: await browser.userAgent() })
    await page.waitForSelector('.maplibregl-canvas')
    await wait(1500)
    if (await page.$('.icon-row')) await click('Leeren')
    const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
    await touch('touchStart', [[80, 200]])
    for (let i = 1; i < 15; i++) await touch('touchMove', [[80 + i * 14, 200 + Math.sin(i) * 12]])
    await touch('touchEnd', [])
    await ready()
    const drawn = await page.evaluate(() => JSON.parse(localStorage['guest:draft']).strokes.length)
    assert.equal(drawn, 1)
    const compass = () => page.$eval('.maplibregl-ctrl-compass .maplibregl-ctrl-icon', el => el.style.transform)
    const viewport = () => page.evaluate(() => JSON.parse(localStorage['guest:viewport']))
    const flat = await compass()
    // Start below the floating drawing toolbar, with both touches on the canvas.
    const beforePan = await viewport()
    await touch('touchStart', [[110, 255], [250, 255]])
    for (let i = 1; i <= 10; i++) await touch('touchMove', [[110, 255 + i * 6], [250, 255 + i * 6]])
    await touch('touchEnd', [])
    await page.waitForFunction(lat => JSON.parse(localStorage['guest:viewport']).center[1] > lat, { timeout: 5000 }, beforePan.center[1])
    assert.equal(await compass(), flat, 'vertical two-finger pan must not tilt the map')
    const beforeZoom = await viewport()
    await touch('touchStart', [[120, 235], [240, 295]])
    for (let i = 1; i < 10; i++) await touch('touchMove', [[120 - i * 4, 235], [240 + i * 4, 295]])
    await touch('touchEnd', [])
    await page.waitForFunction(z => JSON.parse(localStorage['guest:viewport']).zoom > z, { timeout: 5000 }, beforeZoom.zoom)
    assert.equal(await compass(), flat, 'pinching at an angle must not rotate the map')
    assert.equal(await page.evaluate(() => JSON.parse(localStorage['guest:draft']).strokes.length), 1)
    ok('one finger draws, two fingers pan and zoom without drawing, tilting or rotating')
    // what sits on top at the middle of an element, so covered buttons fail
    const reachable = selector =>
        page.$eval(selector, el => {
            const r = el.getBoundingClientRect()
            return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        })
    for (const s of ['.save .primary', '.menu summary', '.sheet-bar', '.icon-row button']) assert(await reachable(s), `${s} is covered`)
    assert(!(await page.$eval('.panel-body', el => el.checkVisibility())))
    await page.click('.sheet-bar')
    assert(await reachable('.types label'))
    await page.click('.sheet-bar')
    ok('on a phone the settings open and close, nothing covers the save button')
    await click('Leeren')
    for (const spot of [[100, 200], [220, 260], [230, 270]]) {
        await touch('touchStart', [spot])
        await touch('touchEnd', [])
        // the second point opens the profile, which must not shift the map
        await wait(600)
    }
    assert.equal((await strokes()).length, 1)
    ok('a finger tap near a point removes it')
    await click('Leeren')
    await touch('touchStart', [[150, 200]])
    await touch('touchMove', [[156, 206]])
    await touch('touchMove', [[159, 207]])
    await touch('touchEnd', [])
    assert.deepEqual((await strokes()).map(s => s.length), [1])
    ok('a shaky tap is still a point')
    assert.deepEqual(errors, [])
    ok('no page errors')
} catch (e) {
    console.error('FAILED', e.stack, errors)
    await page.screenshot({ path: join(dir, 'failed.png') }).catch(() => {})
    console.error(join(dir, 'failed.png'))
    process.exitCode = 1
}
await browser.close()
