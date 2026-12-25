import { afterEach, describe, expect, it, vi } from 'vitest'
import { countTurns, fetchRoute, findSpurs, type Point3, type RouteRequest } from '../src/lib/routing'
import { line } from './helpers'

const A: Point3 = [15.0, 47.0, 0]
const B: Point3 = [15.01, 47.0, 0]
const DEAD_END: Point3 = [15.01, 47.005, 0]
const C: Point3 = [15.02, 47.0, 0]

const reply = (coords: Point3[], snapped: Point3[]) => ({
    ok: true,
    status: 200,
    json: async () => ({
        paths: [
            {
                distance: 1000,
                ascend: 10,
                descend: 5,
                points: { coordinates: coords },
                snapped_waypoints: { coordinates: snapped },
                details: {
                    surface: [[0, coords.length - 1, 'gravel']],
                    road_class: [[0, 1, 'cycleway'], [1, coords.length - 1, 'primary']],
                    bike_road_access: [[0, coords.length - 1, 'missing']],
                    street_name: [[0, 1, 'Herrengasse'], [1, coords.length - 1, null]],
                    bike_network: [[0, coords.length - 1, 'missing']],
                },
            },
        ],
    }),
})
const failure = (status: number, body: unknown) => ({ ok: false, status, json: async () => body })
const sent = (fetchMock: ReturnType<typeof vi.fn>, call: number) => JSON.parse(fetchMock.mock.calls[call][1].body)
const base: RouteRequest = {
    points: [
        [15, 47],
        [15.01, 47.005],
        [15.02, 47],
    ],
    typeId: 'tour',
    flexible: true,
}

afterEach(() => vi.unstubAllGlobals())

describe('findSpurs', () => {
    it('measures the dead end and names the junction', () => {
        const [, spur] = findSpurs([A, B, DEAD_END, B, C], [A, DEAD_END, C])
        expect(spur.length).toBeCloseTo(0.005 * 111_320, 0)
        expect(spur.junction).toEqual(B)
    })
    it('reports none when the route passes straight through', () => {
        expect(findSpurs([A, B, C], [A, B, C])[1].length).toBe(0)
    })
})

describe('fetchRoute', () => {
    it('moves a dead-end waypoint to the junction and routes again', async () => {
        const f = vi
            .fn()
            .mockResolvedValueOnce(reply([A, B, DEAD_END, B, C], [A, DEAD_END, C]))
            .mockResolvedValueOnce(reply([A, B, C], [A, B, C]))
        vi.stubGlobal('fetch', f)
        const route = await fetchRoute(base)
        expect(f).toHaveBeenCalledTimes(2)
        expect(sent(f, 1).points[1]).toEqual([15.01, 47.0])
        expect(route.coords).toEqual([A, B, C])
        expect(route.facts).toMatchObject({ unpaved: 1, busy: 0.5, main: 0.5, cycleway: 0.5, network: 0 })
        expect(route.stops).toBeUndefined()
    })
    it('keeps places the user tapped, even in a dead end', async () => {
        const f = vi.fn().mockResolvedValue(reply([A, B, DEAD_END, B, C], [A, DEAD_END, C]))
        vi.stubGlobal('fetch', f)
        const route = await fetchRoute({ ...base, flexible: false })
        expect(f).toHaveBeenCalledTimes(1)
        expect(route.stops!.map(s => s.point)).toEqual(base.points)
        // no street has a name within reach of the dead end and the finish
        expect(route.stops!.map(s => s.name)).toEqual(['Herrengasse', '', ''])
        expect(route.stops![2].at).toBeCloseTo(1000)
    })
    it('explains server errors and recognises a missing server', async () => {
        const f = vi.fn()
        vi.stubGlobal('fetch', f)
        f.mockResolvedValueOnce(failure(400, { message: 'Point 0 is out of bounds: 9,47' }))
        await expect(fetchRoute(base)).rejects.toMatchObject({ message: expect.stringContaining('Steiermark') })
        f.mockResolvedValueOnce(failure(502, null))
        await expect(fetchRoute(base)).rejects.toMatchObject({ offline: true })
        f.mockRejectedValueOnce(new TypeError('failed'))
        await expect(fetchRoute(base)).rejects.toMatchObject({ offline: true })
    })
    it('never sends a factor above 1, which Landmarks routing would reject', async () => {
        const { RIDE_TYPES } = await import('../src/lib/rideTypes')
        for (const t of RIDE_TYPES) for (const r of t.rules) expect(Number(r.multiply_by)).toBeLessThanOrEqual(1)
    })
})

it('counts sharp corners but not a straight road', () => {
    expect(countTurns(line(Array(20).fill(0)))).toBe(0)
    expect(countTurns([A, B, DEAD_END])).toBe(1)
})
