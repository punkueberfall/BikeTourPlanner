/** Runs against the real routing server: `npm run test:live` with routing/serve.ps1 up. */
import { beforeAll, describe, expect, it } from 'vitest'
import { RIDE_TYPES, WAYS } from '../src/lib/rideTypes'
import { fetchRoute, metres, type Point2, type Point3 } from '../src/lib/routing'
import { planSketch, type Stroke } from '../src/lib/sketch'
import { fits, retraced, suggest, type Range, type Search } from '../src/lib/suggest'

const GRAZ: Point2 = [15.4395, 47.0707]
const hills: Stroke = Array.from({ length: 30 }, (_, i) => {
    const s = i / 29
    return [15.2 + 0.18 * s + Math.sin(s * 14) * 0.01, 47.05 + 0.07 * s + Math.cos(s * 9) * 0.01]
})

/** Length of the way that the route takes back exactly as it came, turning at point i. */
function spurAt(coords: Point3[], i: number): number {
    let length = 0
    for (let k = 1; coords[i - k] && coords[i + k] && metres(coords[i - k], coords[i + k]) === 0; k++)
        length += metres(coords[i + k - 1], coords[i + k])
    return length
}

describe.runIf(import.meta.env.MODE === 'live')('live routing', () => {
    beforeAll(() => {
        const real = globalThis.fetch
        const server = process.env.BROUTER_URL ?? 'http://127.0.0.1:17777'
        globalThis.fetch = (url, init) => real(server + String(url), init)
    })

    it.each([0, 55, 100])('sketch at fidelity %i has no dead-end detours', async fidelity => {
        const plan = planSketch([hills], fidelity, 'tour')!
        const route = await fetchRoute(plan)
        expect(Math.max(...route.coords.map((_, i) => spurAt(route.coords, i)))).toBeLessThan(400)
        console.log(`fidelity ${fidelity}: ${(route.distance / 1000).toFixed(1)} km, +${route.ascend.toFixed(0)} m`)
    })

    it.each(RIDE_TYPES.map(t => [t.id, t] as const))(
        'suggests %s routes of the wanted length',
        async (id, type) => {
            const started = performance.now()
            const length = type.length.initial
            const shape = id === 'tt' ? 'return' : 'loop'
            const found = await suggest({
                start: GRAZ,
                typeId: id,
                shape,
                length: [length * 0.9, length * 1.1],
                ascend: [0, Infinity],
                ways: 'any',
            })
            console.log(`${id} ${length} km ${shape}, ${((performance.now() - started) / 1000).toFixed(1)} s`)
            for (const { route, heading } of found) {
                const f = route.facts!
                console.log(
                    `  ${heading}° ${(route.distance / 1000).toFixed(1)} km +${route.ascend.toFixed(0)} m | paved ${(f.paved * 100).toFixed(0)}% unpaved ${(f.unpaved * 100).toFixed(0)}% busy ${(f.busy * 100).toFixed(0)}% net ${(f.network * 100).toFixed(0)}% turns ${f.turnsPerKm.toFixed(1)}/km twice ${(retraced(route.coords) * 100).toFixed(0)}%`,
                )
            }
            expect(found.length).toBeGreaterThanOrEqual(2)
            expect(Math.abs(found[0].route.distance / 1000 - length) / length).toBeLessThan(0.15)
        },
        60_000,
    )

    const search = (over: Partial<Search>): Search => ({
        start: GRAZ,
        typeId: 'schnell',
        shape: 'loop',
        length: [55, 65],
        ascend: [0, Infinity],
        ways: 'any',
        ...over,
    })

    it.each<[Range, Range]>([
        [
            [55, 65],
            [1200, 1700],
        ],
        [
            [30, 60],
            [0, 600],
        ],
        [
            [20, 100],
            [800, 1000],
        ],
    ])(
        'stays inside %j km and %j m',
        async (length, ascend) => {
            const wanted = search({ length, ascend })
            const found = await suggest(wanted)
            console.log(
                `${length} km ${ascend} m:`,
                found.map(s => `${(s.route.distance / 1000).toFixed(1)} km +${s.route.ascend.toFixed(0)}`),
            )
            expect(found.length).toBeGreaterThan(0)
            expect(found.every(s => fits(s.route, wanted))).toBe(true)
        },
        60_000,
    )

    it('still offers the closest routes when nothing fits', async () => {
        const wanted = search({ length: [60, 65], ascend: [0, 50] })
        const found = await suggest(wanted)
        expect(found.length).toBeGreaterThan(0)
        expect(found.some(s => fits(s.route, wanted))).toBe(false)
    }, 60_000)

    it('follows the way preference between tapped places and names them', async () => {
        const taps: Stroke[] = [[[15.4, 47.06]], [GRAZ], [[15.47, 47.08]]]
        const routes = await Promise.all(WAYS.map(w => fetchRoute(planSketch(taps, 50, 'tour', w.id)!)))
        const facts = Object.fromEntries(WAYS.map((w, i) => [w.id, routes[i].facts!]))
        for (const [i, w] of WAYS.entries())
            console.log(
                `${w.id}: ${(routes[i].distance / 1000).toFixed(1)} km cycleway ${(facts[w.id].cycleway! * 100).toFixed(0)}% main ${(facts[w.id].main! * 100).toFixed(1)}% busy ${(facts[w.id].busy * 100).toFixed(0)}%`,
            )
        console.log(routes[0].stops)
        expect(facts.side.main).toBeLessThan(0.02)
        expect(facts.bike.cycleway).toBeGreaterThan(facts.any.cycleway!)
        expect(facts.bikeonly.cycleway).toBeGreaterThanOrEqual(facts.bike.cycleway! - 0.02)
        expect(routes[0].stops!.map(s => s.point)).toEqual(taps.map(t => t[0]))
        expect(routes[0].stops![2].at).toBeCloseTo(routes[0].distance, -1)
    })

    it.each(['tour', 'schnell', 'gravel', 'genuss'])(
        'suggests %s routes for every way preference',
        async typeId => {
            const mean = async (ways: Search['ways']) => {
                const found = await suggest(search({ typeId, length: [35, 50], ways }))
                expect(found.length).toBeGreaterThan(0)
                const share = (key: 'busy' | 'main' | 'cycleway') =>
                    found.reduce((sum, s) => sum + s.route.facts![key]!, 0) / found.length
                return { busy: share('busy'), main: share('main'), cycleway: share('cycleway') }
            }
            const any = await mean('any')
            const { busy: quiet } = await mean('quiet')
            const { main: side } = await mean('side')
            const { cycleway: bike } = await mean('bike')
            const { cycleway: only } = await mean('bikeonly')
            const { busy, main, cycleway: plain } = any
            console.log(
                typeId,
                Object.entries({ busy, quiet, main, side, plain, bike, only })
                    .map(([k, v]) => `${k} ${(v * 100).toFixed(0)}%`)
                    .join(' '),
            )
            expect(quiet).toBeLessThanOrEqual(busy + 0.01)
            expect(side).toBeLessThan(0.05)
            expect(bike).toBeGreaterThan(plain)
            expect(only).toBeGreaterThan(plain)
        },
        60_000,
    )
})
