import { expect, it, vi } from 'vitest'
import { metres } from '../src/lib/routing'
import type { WaysId } from '../src/lib/rideTypes'
import {
    fits,
    MAX_CONCURRENCY,
    pickDiverse,
    retraced,
    runPool,
    score,
    shapePoints,
    suggest,
    windPenalty,
    type Search,
    type Suggestion,
} from '../src/lib/suggest'
import { line, route } from './helpers'

const search: Search = {
    start: [15.44, 47.07],
    typeId: 'tour',
    shape: 'loop',
    length: [45, 55],
    ascend: [400, 600],
    ways: 'any',
}

it('builds loops of the requested size that return to the start', () => {
    const p = shapePoints(search.start, 'loop', 40, 90)
    expect(p[0]).toEqual(p[p.length - 1])
    const around = p.slice(1).reduce((sum, q, i) => sum + metres(p[i], q), 0) / 1000
    expect(around).toBeGreaterThan(33)
    expect(around).toBeLessThan(40)
})

it('ranks by length and climbing', () => {
    const good = route({ distance: 50_000, ascend: 500 })
    expect(score(good, search)).toBeLessThan(score(route({ distance: 65_000, ascend: 500 }), search))
    expect(score(good, search)).toBeLessThan(score(route({ distance: 50_000, ascend: 1200 }), search))
    expect(score(route({ distance: 50_000, ascend: 1200 }), { ...search, ascend: [0, Infinity] })).toBe(0)
})

it('prefers the route with fewer main roads when asked to', () => {
    const facts = { paved: 1, unpaved: 0, network: 0, busy: 0, climbPerKm: 10, turnsPerKm: 1 }
    const calm = route({ distance: 54_000, ascend: 600, facts })
    const busy = route({ distance: 50_000, ascend: 500, facts: { ...facts, busy: 0.3 } })
    const gap = (ways: WaysId) => score(busy, { ...search, ways }) - score(calm, { ...search, ways })
    expect(gap('quiet')).toBeGreaterThan(0)
    expect(gap('quiet')).toBeGreaterThan(gap('any'))
})

it('does not offer two routes in the same direction, also across north', () => {
    const s = (heading: number, distance: number): Suggestion => ({
        route: route({ distance, ascend: 500 }),
        points: [],
        heading,
    })
    const picked = pickDiverse([s(0, 50_000), s(330, 56_000), s(90, 58_000), s(180, 57_000)], search, 4)
    expect(picked.map(p => p.heading)).toEqual([0, 180, 90])
})

it('measures how much of a loop is ridden twice', () => {
    const out = line([400, 400, 400])
    expect(retraced(out)).toBe(0)
    expect(retraced([...out, out[1], out[0]])).toBeCloseTo(0.5)
})

it('takes both limits literally, and an open upper end as no limit', () => {
    const r = (distance: number, ascend: number) => route({ distance, ascend })
    expect(fits(r(45_000, 400), search)).toBe(true)
    expect(fits(r(55_100, 500), search)).toBe(false)
    expect(fits(r(50_000, 399), search)).toBe(false)
    expect(fits(r(50_000, 9000), { ...search, ascend: [400, Infinity] })).toBe(true)
})

it('corrects the length of a direction, but gives up on one that is far too long', async () => {
    const calls = async (km: number) => {
        const f = vi.fn(async () => ({
            status: 200,
            text: async () =>
                JSON.stringify({
                    features: [
                        {
                            properties: {
                                'track-length': String(km * 1000),
                                'filtered ascend': '500',
                                messages: [['Distance', 'WayTags']],
                            },
                            geometry: { coordinates: line([400, 400, 400]) },
                        },
                    ],
                }),
        }))
        vi.stubGlobal('fetch', f)
        await suggest(search)
        vi.unstubAllGlobals()
        return f.mock.calls.length
    }
    const directions = await calls(50)
    expect(await calls(70)).toBe(directions * 3)
    expect(await calls(150)).toBe(directions)
})

it('bounds concurrent routing requests and reports incremental progress', async () => {
    let active = 0
    let peak = 0
    const ticks: [number, number][] = []
    const tasks = Array.from({ length: 24 }, (_, i) => async () => {
        active++
        peak = Math.max(peak, active)
        await new Promise(r => setTimeout(r, 2))
        active--
        return i
    })
    const results = await runPool(tasks, MAX_CONCURRENCY, undefined, (done, total) => ticks.push([done, total]))
    expect(results).toHaveLength(24)
    expect(peak).toBeLessThanOrEqual(MAX_CONCURRENCY)
    expect(ticks.at(-1)).toEqual([24, 24])
})

it('prefers loops heading into the wind first so the return leg has tailwind', () => {
    const northLoop = route({
        coords: [
            [15.4, 47.0, 400],
            [15.4, 47.1, 400],
            [15.4, 47.2, 400],
            [15.4, 47.1, 400],
            [15.4, 47.0, 400],
        ],
    })
    const southLoop = route({
        coords: [
            [15.4, 47.0, 400],
            [15.4, 46.9, 400],
            [15.4, 46.8, 400],
            [15.4, 46.9, 400],
            [15.4, 47.0, 400],
        ],
    })
    const windy: Search = { ...search, wind: { speedMs: 6, fromDeg: 0 } } // wind from North
    expect(windPenalty(northLoop, windy)).toBeLessThan(windPenalty(southLoop, windy))
})
