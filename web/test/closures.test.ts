import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain ESM module in nas/
import { createOsmClosures, normalizeTomTomIncidents, parseBbox } from '../../nas/closures.mjs'
// @ts-expect-error plain ESM module in nas/
import { createSyncServer } from '../../nas/sync.mjs'
import {
    boxesAlong,
    checkRouteClosures,
    clearClosureCache,
    isNear,
    matchIncidentsToRoute,
    nearestProfileIndex,
    parseSeasonalClosure,
} from '../src/lib/closures'

afterEach(() => {
    vi.unstubAllGlobals()
    clearClosureCache()
})

describe('pass & road closure checks', () => {
    it('evaluates OSM winter-closure date ranges across year boundaries', () => {
        const winter = new Date('2026-12-26T12:00:00Z')
        const summer = new Date('2026-07-15T12:00:00Z')
        expect(parseSeasonalClosure('no @ (Nov-May)', winter)).toMatchObject({ active: true, snowOnly: false })
        expect(parseSeasonalClosure('no @ (Nov-May)', summer)).toMatchObject({ active: false, snowOnly: false })
        expect(parseSeasonalClosure('no @ (Oct 15-May 15)', new Date('2026-10-10T12:00:00Z'))).toMatchObject({
            active: false,
        })
        expect(parseSeasonalClosure('no @ (Oct 15-May 15)', new Date('2026-10-20T12:00:00Z'))).toMatchObject({
            active: true,
        })
        expect(parseSeasonalClosure('no @ snow', winter)).toMatchObject({ active: false, snowOnly: true })
        expect(parseSeasonalClosure('yes @ (Jun-Sep)', winter)).toBeNull()
    })

    it('reads each clause of a restriction, the last matching one counts', () => {
        const at = (month: number) => new Date(2026, month - 1, 15)
        const active = (rule: string, month: number) => parseSeasonalClosure(rule, at(month))?.active
        for (const rule of ['yes @ (May-Oct); no @ (Nov-Apr)', 'no @ (Nov-Apr); yes @ (May-Oct)'])
            expect([active(rule, 7), active(rule, 12)]).toEqual([false, true])
        expect(active('no @ (Oct-May); yes @ (Dec-Jan)', 12)).toBe(false)
        expect(active('no @ (Mo-Fr 07:00-09:00; Sa 08:00-12:00)', 7)).toBeUndefined()
        // snow counts while the season is open
        expect(parseSeasonalClosure('no @ (Nov-Apr); no @ snow', at(7))).toMatchObject({ snowOnly: true })
        expect(parseSeasonalClosure('no @ snow; no @ (Nov-Apr)', at(12))).toMatchObject({ active: true })
    })

    it('finds a point between two distant samples of the route', () => {
        const line: [number, number][] = [
            [15, 47],
            [15.01, 47],
        ]
        expect(isNear([15.005, 47.0005], line, 80)).toBe(true) // 380 m from either end, 56 m from the line
        expect(isNear([15.005, 47.001], line, 80)).toBe(false)
        expect(isNear([15.02, 47], line, 80)).toBe(false)
        expect(isNear([15, 47], [[15, 47]], 80)).toBe(true)
    })

    it('covers a long route with boxes that TomTom accepts', () => {
        const route = Array.from({ length: 600 }, (_, i): [number, number] => [10 + i / 120, 45 + i / 200])
        const boxes = boxesAlong(route)
        expect(boxes.length).toBeGreaterThan(2)
        for (const [w, s, e, n] of boxes)
            // the NAS rounds outwards to 0.05°
            expect((e - w + 0.1) * 111.3 * Math.cos((s * Math.PI) / 180) * (n - s + 0.1) * 111.3).toBeLessThan(10_000)
        for (let i = 1; i < route.length; i++)
            expect(
                boxes.some(([w, s, e, n]) =>
                    [route[i - 1], route[i]].every(([x, y]) => x >= w && x <= e && y >= s && y <= n),
                ),
            ).toBe(true)
        const straight = boxesAlong(Array.from({ length: 600 }, (_, i): [number, number] => [5 + i / 60, 47]))
        expect(straight.length).toBeGreaterThan(2)
        expect(straight.every(b => parseBbox(b.join(',')))).toBe(true)
        expect(boxesAlong([[15, 47]])).toHaveLength(1)
    })

    it('says what it could not check, and asks again next time', async () => {
        const profile = {
            step: 100,
            elevation: [400, 500, 400],
            position: [
                [15.4, 47],
                [15.41, 47],
                [15.42, 47],
            ] as [number, number][],
        }
        const json = (body: unknown, status = 200) =>
            new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
        let broken = true
        const fetchMock = vi.fn(async (url: string) => {
            if (url.startsWith('/api/osm')) return broken ? json({}, 502) : json({ elements: [] })
            if (url.startsWith('/api/')) return broken ? json({}, 502) : json({ enabled: true, incidents: [] })
            if (url.includes('overpass')) return json({ elements: [] })
            return broken ? json({}, 500) : json({ current: { temperature_2m: 12, snow_depth: 0 } })
        })
        vi.stubGlobal('fetch', fetchMock)
        expect(await checkRouteClosures(profile)).toMatchObject({
            warnings: [],
            unchecked: ['Live-Sperren', 'Wintersperren und Baustellen', 'Schnee und Frost'],
        })
        broken = false
        expect(await checkRouteClosures(profile)).toEqual({ warnings: [], tomtomEnabled: true, unchecked: [] })
        const calls = fetchMock.mock.calls.length
        await checkRouteClosures(profile)
        expect(fetchMock).toHaveBeenCalledTimes(calls)
        // the app without a NAS answers every address with its own page
        clearClosureCache()
        vi.stubGlobal('fetch', async (url: string) =>
            url.startsWith('/api/')
                ? new Response('<html>', { headers: { 'Content-Type': 'text/html' } })
                : fetchMock(url),
        )
        expect(await checkRouteClosures(profile)).toMatchObject({ tomtomEnabled: false, unchecked: [] })
    })

    it('asks Overpass once per area, says who is asking, and passes failures on', async () => {
        const good = { elements: [{ type: 'way', id: 1 }] }
        const answers = [new Response('', { status: 406 }), Response.json({ elements: [], remark: 'timed out' })]
        const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => answers.shift() ?? Response.json(good))
        const ask = createOsmClosures({ fetchImpl })
        for (const bad of ['', 'x', '15,47,15.1', Array(13).fill('15,47,15.1,47.1').join(';')])
            expect((await ask(bad)).status).toBe(400)
        expect(fetchImpl).not.toHaveBeenCalled()
        const boxes = '15.41,47.01,15.48,47.08;15.6,47,15.7,47.1'
        vi.spyOn(console, 'error').mockImplementation(() => {})
        let minutes = 0
        const start = Date.now()
        vi.spyOn(Date, 'now').mockImplementation(() => start + minutes * 60_000)
        expect((await ask(boxes)).status).toBe(502)
        minutes = 4
        expect((await ask(boxes)).status).toBe(502)
        expect(fetchImpl).toHaveBeenCalledTimes(1) // a failing service gets a break
        minutes = 6
        expect((await ask(boxes)).status).toBe(502)
        minutes = 12
        expect(await ask(boxes)).toEqual({ status: 200, body: good })
        expect(await ask(boxes)).toEqual({ status: 200, body: good })
        expect(fetchImpl).toHaveBeenCalledTimes(3)
        const { headers, body } = fetchImpl.mock.calls[0][1]
        expect((headers as Record<string, string>)['User-Agent']).toMatch(/^BikeTourPlanner/)
        expect(new URLSearchParams(String(body)).get('data')).toContain(
            'way["highway"="construction"](47,15.4,47.1,15.5);',
        )
    })

    it('does not remember a check that was cancelled', async () => {
        const profile = { step: 0, elevation: [0], position: [[15.4, 47]] as [number, number][] }
        const cancelled = AbortSignal.abort()
        vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
            init.signal!.throwIfAborted()
            return new Response('{"enabled":true,"current":{"temperature_2m":8,"snow_depth":0}}', {
                headers: { 'Content-Type': 'application/json' },
            })
        })
        expect((await checkRouteClosures(profile, '', cancelled)).unchecked).toHaveLength(3)
        expect((await checkRouteClosures(profile)).unchecked).toEqual([])
    })

    it('matches only incidents intersecting the route corridor', () => {
        const route: [number, number][] = [
            [15.4, 47.1],
            [15.45, 47.1],
            [15.5, 47.1],
        ]
        const matched = matchIncidentsToRoute(
            [
                {
                    id: 'hit',
                    category: 'closed',
                    title: 'Wintersperre',
                    detail: 'L316',
                    coords: [
                        [15.4502, 47.1001],
                        [15.452, 47.1001],
                    ],
                },
                {
                    id: 'autobahn',
                    category: 'hazard',
                    title: 'Hindernisse auf der Fahrbahn',
                    detail: 'A2/E66/E59 · Gleisdorf-Süd (Süd Autobahn/A2) – Ilz',
                    coords: [[15.4501, 47.1001]],
                },
                {
                    id: 'schnellstrasse',
                    category: 'closed',
                    title: 'Baustelle',
                    detail: 'S35 · Mixnitz – Frohnleiten',
                    coords: [[15.4501, 47.1001]],
                },
                {
                    id: 'stelvio',
                    category: 'closed',
                    title: 'Wintersperre',
                    detail: 'SS38 · Passo dello Stelvio',
                    coords: [[15.4501, 47.1001]],
                },
                { id: 'far', category: 'closed', title: 'Andere Straße', detail: 'B67', coords: [[15.45, 47.15]] },
            ],
            route,
        )
        expect(matched.map(m => m.id)).toEqual(['tt-hit', 'tt-stelvio'])
        expect(matched[0].severity).toBe('danger')
        expect(nearestProfileIndex(matched[0].point, route)).toBe(1)
    })

    it('validates bbox and normalizes TomTom Incidents v5 payloads in nas/closures.mjs', () => {
        expect(parseBbox('15.0,47.0,15.5,47.5')).toEqual([15, 47, 15.5, 47.5])
        expect(parseBbox('10,40,20,50')).toBeNull() // > 4 deg span rejected
        expect(parseBbox('bad')).toBeNull()
        const normalized = normalizeTomTomIncidents({
            incidents: [
                {
                    geometry: {
                        type: 'LineString',
                        coordinates: [
                            [15.4, 47.2],
                            [15.42, 47.21],
                        ],
                    },
                    properties: {
                        id: 'inc-1',
                        iconCategory: 8,
                        from: 'Passail',
                        to: 'Rechberg',
                        roadNumbers: ['B64'],
                        events: [{ description: 'Wintersperre' }],
                    },
                },
                {
                    geometry: {
                        type: 'LineString',
                        coordinates: [
                            [15.65, 47.1],
                            [15.72, 47.11],
                        ],
                    },
                    properties: {
                        id: 'inc-a2',
                        iconCategory: 3,
                        from: 'Gleisdorf-Süd (Süd Autobahn/A2)',
                        to: 'Ilz - Fürstenfeld (Süd Autobahn/A2)',
                        roadNumbers: ['A2', 'E66', 'E59'],
                        events: [{ description: 'Hindernisse auf der Fahrbahn' }],
                    },
                },
            ],
        })
        expect(normalized).toEqual([
            {
                id: 'inc-1',
                category: 'closed',
                title: 'Wintersperre',
                detail: 'B64 · Passail – Rechberg',
                coords: [
                    [15.4, 47.2],
                    [15.42, 47.21],
                ],
            },
        ])
    })

    it('proxies /api/closures with caching and graceful disabled mode', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'biketour-closures-'))
        const mockFetch = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                incidents: [
                    {
                        geometry: { type: 'Point', coordinates: [15.45, 47.2] },
                        properties: { id: 'x1', iconCategory: 8, events: [{ description: 'Straße gesperrt' }] },
                    },
                ],
            }),
        })
        const server = createSyncServer({ dataDir: dir, tomtomKey: 'test-key', fetchImpl: mockFetch })
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
        const { port } = server.address() as AddressInfo
        try {
            const r1 = await fetch(`http://127.0.0.1:${port}/api/closures?bbox=15.41,47.18,15.48,47.22`)
            expect(r1.status).toBe(200)
            const b1 = (await r1.json()) as { enabled: boolean; cached: boolean; incidents: unknown[] }
            expect(b1.enabled).toBe(true)
            expect(b1.cached).toBe(false)
            expect(b1.incidents).toHaveLength(1)

            // Second request in same quantized bbox hits 10-min cache -> 0 extra TomTom calls
            const r2 = await fetch(`http://127.0.0.1:${port}/api/closures?bbox=15.42,47.19,15.47,47.21`)
            const b2 = (await r2.json()) as { cached: boolean }
            expect(b2.cached).toBe(true)
            expect(mockFetch).toHaveBeenCalledTimes(1)
        } finally {
            server.close()
            rmSync(dir, { recursive: true, force: true })
        }
    })
})

it('separates similar 600-sample routes and changed summits, and reports incomplete measurements', async () => {
    const position = Array.from({ length: 600 }, (_, i): [number, number] => [15 + i / 10000, 47])
    const elevation: number[] = position.map((_, i) => (i === 125 ? 1200 : 500))
    const profile = { step: 8, position, elevation }
    let weather: { temperature_2m: number | null; snow_depth: number | null } = { temperature_2m: 8, snow_depth: 0 }
    const peaks: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
        if (url.includes('open-meteo')) {
            peaks.push(new URL(url).searchParams.get('latitude')!)
            return Response.json({ current: weather })
        }
        return Response.json({ enabled: true, incidents: [], elements: [] })
    })
    expect((await checkRouteClosures(profile)).warnings).toEqual([])
    await checkRouteClosures(structuredClone(profile))
    expect(peaks).toHaveLength(1)
    const other = structuredClone(profile)
    other.position[125][1] = 47.01
    weather = { temperature_2m: -3, snow_depth: 0.25 }
    expect((await checkRouteClosures(other)).warnings[0]).toMatchObject({
        at: 125,
        title: expect.stringContaining('25 cm'),
    })
    expect(peaks).toEqual(['47.0000', '47.0100'])
    other.position[40][1] = 47.001
    await checkRouteClosures(other)
    expect(peaks).toHaveLength(3)
    other.elevation[90] = 1300
    weather = { temperature_2m: 7, snow_depth: null }
    expect((await checkRouteClosures(other)).unchecked).toContain('Schnee und Frost')
    weather = { temperature_2m: null, snow_depth: 0.25 }
    expect(await checkRouteClosures(other)).toMatchObject({
        unchecked: ['Schnee und Frost'],
        warnings: [{ at: 90, severity: 'danger' }],
    })
    weather = { temperature_2m: null, snow_depth: null }
    expect((await checkRouteClosures(other)).unchecked).toContain('Schnee und Frost')
})
