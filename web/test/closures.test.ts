import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain ESM module in nas/
import { normalizeTomTomIncidents, parseBbox } from '../../nas/closures.mjs'
// @ts-expect-error plain ESM module in nas/
import { createSyncServer } from '../../nas/sync.mjs'
import {
    clearClosureCache,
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
