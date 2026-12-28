import { rideTimes } from '../src/lib/profile'
import { toGpx } from '../src/lib/gpx'
import { walkingLabel } from '../src/lib/format'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { countTurns, fetchRoute, type Point3, type RouteRequest } from '../src/lib/routing'
import { line } from './helpers'

const A: Point3 = [15.0, 47.0, 0]
const B: Point3 = [15.01, 47.0, 0]
const DEAD_END: Point3 = [15.01, 47.005, 0]
const C: Point3 = [15.02, 47.0, 0]

const header = ['Longitude', 'Latitude', 'Elevation', 'Distance', 'WayTags']
const reply = (coords: Point3[], ...rows: [metres: number, tags: string][]) => ({
    status: 200,
    text: async () =>
        JSON.stringify({
            features: [
                {
                    properties: {
                        'track-length': '1000',
                        'filtered ascend': '10',
                        messages: [header, ...rows.map(([m, tags]) => ['0', '0', '0', String(m), tags])],
                    },
                    geometry: { coordinates: coords },
                },
            ],
        }),
})
const failure = (status: number, body: string) => ({ status, text: async () => body })
const sent = (fetchMock: ReturnType<typeof vi.fn>, call = 0): URLSearchParams => {
    const { body } = fetchMock.mock.calls[call][1]
    expect(body).toContain('&profile:') // an encoded colon makes BRouter ignore the factor without a word
    return new URLSearchParams(body)
}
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

describe('fetchRoute', () => {
    it('works out the shares from the tags of each stretch', async () => {
        const f = vi
            .fn()
            .mockResolvedValue(
                reply(
                    [A, B, C],
                    [500, 'highway=cycleway surface=gravel route_bicycle_lcn=yes'],
                    [300, 'highway=primary_link surface=asphalt bicycle=designated'],
                    [200, 'highway=tertiary'],
                ),
            )
        vi.stubGlobal('fetch', f)
        const route = await fetchRoute(base)
        expect(route.coords).toEqual([A, B, C])
        expect(route).toMatchObject({
            distance: 1000,
            ascend: 10,
            descend: 10,
            surface: { unpaved: 500, paved: 300, unknown: 200 },
        })
        expect(route.facts).toMatchObject({ unpaved: 0.5, busy: 0.3, main: 0.5, cycleway: 0.5, network: 0.5 })
        expect(route.stops).toBeUndefined()
        expect(sent(f).get('profile:correctMisplacedViaPoints')).toBe('1')
    })
    it('keeps places the user tapped, even in a dead end', async () => {
        const f = vi.fn().mockResolvedValue(reply([A, B, DEAD_END, B, C], [1000, 'highway=track']))
        vi.stubGlobal('fetch', f)
        const route = await fetchRoute({ ...base, flexible: false })
        expect(sent(f).get('profile:correctMisplacedViaPoints')).toBe('0')
        expect(sent(f).get('lonlats')).toBe('15.000000,47.000000|15.010000,47.005000|15.020000,47.000000')
        expect(route.stops!.map(s => s.point)).toEqual(base.points)
        expect(route.stops!.map(s => Math.round(s.at))).toEqual([0, 500, 1000])
    })
    it('multiplies the factors of ride type and way preference', async () => {
        const f = vi.fn().mockResolvedValue(reply([A, B, C]))
        vi.stubGlobal('fetch', f)
        await fetchRoute({ ...base, typeId: 'gravel', extraCosts: [{ primary: 10, traffic: 6 }] })
        expect(['primary', 'secondary', 'traffic'].map(k => sent(f).get(`profile:${k}`))).toEqual(['25', '2.5', '6'])
    })
    it('leaves out a shaping point that cannot be reached, but never a tapped one', async () => {
        const f = vi.fn()
        vi.stubGlobal('fetch', f)
        const island = failure(400, 'target island detected for section 0\n')
        f.mockResolvedValueOnce(island).mockResolvedValueOnce(reply([A, B, C]))
        await fetchRoute(base)
        expect(sent(f, 1).get('lonlats')).toBe('15.000000,47.000000|15.020000,47.000000')
        f.mockResolvedValueOnce(island)
        await expect(fetchRoute({ ...base, flexible: false })).rejects.toThrow('Radverbindung')
        f.mockResolvedValue(failure(400, 'target island detected for section 1\n'))
        await expect(fetchRoute(base)).rejects.toThrow('Radverbindung')
    })
    it('thins out the shaping points when BRouter does not say which one is to blame', async () => {
        const f = vi
            .fn()
            .mockResolvedValueOnce(failure(400, 'no track found at pass=0\n'))
            .mockResolvedValue(reply([A, B, C]))
        vi.stubGlobal('fetch', f)
        await fetchRoute({
            ...base,
            points: [
                [15, 47],
                [15.1, 47],
                [15.2, 47],
                [15.3, 47],
            ],
        })
        expect(sent(f, 1).get('lonlats')).toBe('15.000000,47.000000|15.200000,47.000000|15.300000,47.000000')
    })
    it('does not try again after the time limit', async () => {
        const f = vi.fn().mockResolvedValue(failure(400, 'pass0 timeout after 8 seconds\n'))
        vi.stubGlobal('fetch', f)
        await expect(fetchRoute(base)).rejects.toMatchObject({
            message: expect.stringContaining('dauert zu lange'),
            timeout: true,
            offline: false,
        })
        expect(f).toHaveBeenCalledTimes(1)
    })
    it('aborts hung requests after the client timeout', async () => {
        const f = vi.fn(
            (_url: string, init: RequestInit) =>
                new Promise((_resolve, reject) => {
                    init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
                }),
        )
        vi.stubGlobal('fetch', f)
        await expect(fetchRoute(base, undefined, 25)).rejects.toMatchObject({ timeout: true, offline: false })
    })
    it('explains server errors and recognises a missing server', async () => {
        const f = vi.fn()
        vi.stubGlobal('fetch', f)
        f.mockResolvedValueOnce(failure(400, 'datafile E5_N20.rd5 not found\n'))
        await expect(fetchRoute({ ...base, flexible: false })).rejects.toMatchObject({
            message: expect.stringContaining('keine Karte'),
            offline: false,
        })
        f.mockResolvedValueOnce(failure(502, ''))
        await expect(fetchRoute(base)).rejects.toMatchObject({ offline: true })
        f.mockRejectedValueOnce(new TypeError('failed'))
        await expect(fetchRoute(base)).rejects.toMatchObject({ offline: true })
    })
})

it('counts sharp corners but not a straight road', () => {
    expect(countTurns(line(Array(20).fill(0)))).toBe(0)
    expect(countTurns([A, B, DEAD_END])).toBe(1)
})

it('reports an unmapped mandatory turn even when fixed coordinates are copied', async () => {
    const f = vi.fn().mockResolvedValue(failure(400, 'via1-position not mapped'))
    vi.stubGlobal('fetch', f)
    await expect(fetchRoute({ ...base, fixed: [[15.01, 47.005]] })).rejects.toThrow(/fester Zwischenpunkt/)
    expect(f).toHaveBeenCalledTimes(1)
    expect(sent(f).get('lonlats')).toContain('47.005000,m')
})

it('only thins optional samples, stops when none remain, and keeps mandatory turns after reindexing', async () => {
    const f = vi
        .fn()
        .mockResolvedValueOnce(failure(400, 'via2-position not mapped'))
        .mockResolvedValue(failure(400, 'no track found'))
    vi.stubGlobal('fetch', f)
    await expect(
        fetchRoute({
            ...base,
            points: [
                [15, 47],
                [15.1, 47],
                [15.2, 47],
                [15.3, 47],
                [15.4, 47],
                [15.5, 47],
            ],
            fixed: [
                [15.1, 47],
                [15.3, 47],
            ],
        }),
    ).rejects.toThrow(/Zwischenpunkt/)
    expect(f).toHaveBeenCalledTimes(3)
    expect(sent(f, 2).get('lonlats')).toBe(
        '15.000000,47.000000|15.100000,47.000000,m|15.300000,47.000000,m|15.500000,47.000000',
    )
})

it('keeps cycling exceptions distinct from pushing in the summary, time and GPX', async () => {
    const f = vi
        .fn()
        .mockResolvedValue(
            reply(
                [A, B, C],
                [200, 'highway=residential oneway=yes reversedirection=yes oneway:bicycle=no'],
                [100, 'highway=residential oneway=yes reversedirection=yes foot=yes'],
                [100, 'highway=residential bicycle=dismount'],
                [200, 'highway=residential oneway=yes reversedirection=yes cycleway=opposite_lane'],
                [100, 'highway=residential oneway=-1'],
                [300, 'highway=residential oneway=yes'],
            ),
        )
    vi.stubGlobal('fetch', f)
    const route = await fetchRoute(base)
    expect(route.walking).toEqual([
        { from: 200, to: 400 },
        { from: 600, to: 700 },
    ])
    expect(walkingLabel(route.walking!)).toBe('300 m schieben')
    const profile = { step: 500, position: base.points, elevation: [0, 0, 0] }
    const rider = { ftp: 200, weight: 75 }
    const ride = rideTimes(profile, rider, 0.7, 0.006)
    const mixed = rideTimes(profile, rider, 0.7, 0.006, undefined, route.walking)
    expect(mixed[1]).toBeCloseTo(ride[1] * 0.6 + 180)
    expect(mixed[2]).toBeCloseTo(ride[2] * 0.7 + 270)
    expect(toGpx('Test', route.coords, route.walking)).toContain(
        'Fahrrad schieben: 200–400 m ab Start, 600–700 m ab Start',
    )
})

it.each([
    [507, '', 'Speicherplatz'],
    [400, 'datafile E5_N20.rd5 not found', 'keine Karte'],
] as const)('reports infrastructure error %i without dropping points', async (code, body, reason) => {
    const f = vi.fn().mockResolvedValue(failure(code, body))
    vi.stubGlobal('fetch', f)
    await expect(fetchRoute({ ...base, fixed: [base.points[1]] })).rejects.toThrow(reason)
    expect(f).toHaveBeenCalledTimes(1)
})

it.each([
    ['oneway:bicycle=yes reversedirection=yes foot=yes', true],
    ['oneway=yes reversedirection=yes cycleway:left=opposite_lane', false],
    ['oneway=yes reversedirection=yes bicycle:backward=yes', false],
    ['bicycle:forward=no foot=yes', true],
] as const)('reads walking direction for %s', async (tags, push) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply([A, B, C], [1000, 'highway=residential ' + tags])))
    expect((await fetchRoute(base)).walking).toEqual(push ? [{ from: 0, to: 1000 }] : undefined)
})
