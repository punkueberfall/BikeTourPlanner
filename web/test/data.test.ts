// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { climbing, fromGpx, toGpx } from '../src/lib/gpx'
import { byMonth, byType, ridesOf, surfaceMix, totals, yearsOf } from '../src/lib/stats'
import { deleteTour, loadTours, loadViewport, parseBackup, putTours, saveViewport, toBackup } from '../src/lib/store'
import { line, route, tour } from './helpers'

describe('GPX', () => {
    it('round-trips a route with awkward characters in the name', () => {
        const coords = line([400, 420, 440])
        const back = fromGpx(toGpx('Graz & <Gleisdorf> "Ost"', coords), 'x')
        expect(back.name).toBe('Graz & <Gleisdorf> "Ost"')
        expect(back.route.coords).toEqual(coords)
        expect(back.date).toBeNull()
        expect(back.route.distance).toBeCloseTo(200, 0)
    })
    it('reads the date of a recorded ride and fills missing elevations', () => {
        const xml = `<gpx><trk><trkseg><trkpt lat="47" lon="15"><ele>400</ele><time>2026-07-04T10:00:00Z</time></trkpt><trkpt lat="47.1" lon="15"/></trkseg></trk></gpx>`
        const t = fromGpx(xml, 'Datei')
        expect(t).toMatchObject({ name: 'Datei', date: '2026-07-04' })
        expect(t.route.coords[1][2]).toBe(400)
    })
    it('rejects broken files', () => {
        expect(() => fromGpx('<gpx>', 'x')).toThrow(/GPX/)
        expect(() => fromGpx('<gpx/>', 'x')).toThrow(/keine Strecke/)
    })
    it('ignores GPS noise in the climbing', () => {
        expect(climbing(line([400, 402, 400, 403, 450, 448, 400]))).toEqual({ ascend: 50, descend: 50 })
    })
    it('ignores empty lat/lon attributes and finds delayed or metadata timestamps', () => {
        const xml = `<gpx><metadata><time>2026-08-09T07:00:00Z</time></metadata><trk><trkseg>
            <trkpt lat="" lon=""><ele></ele></trkpt>
            <trkpt lat="47.0" lon="15.0"><ele>400</ele></trkpt>
            <trkpt lat="47.1" lon="15.0"><ele></ele></trkpt>
        </trkseg></trk></gpx>`
        const t = fromGpx(xml, 'Datei')
        expect(t.route.coords).toEqual([
            [15, 47, 400],
            [15, 47.1, 400],
        ])
        expect(t.date).toBe('2026-08-09')
    })
})

describe('store', () => {
    it('saves, updates and deletes', async () => {
        await putTours([tour(), tour({ id: 'b', createdAt: '2026-06-01T10:00:00.000Z' })])
        expect((await loadTours()).map(t => t.id)).toEqual(['b', 'a'])
        await putTours([tour({ name: 'Neu' })])
        await deleteTour('b')
        expect((await loadTours()).map(t => t.name)).toEqual(['Neu'])
    })
    it('accepts its own backup and refuses anything else', () => {
        expect(parseBackup(toBackup([tour()]))).toEqual([tour()])
        for (const bad of [
            '',
            '{}',
            '{"app":"bike-tour-planner","tours":[{"id":"a"}]}',
            toBackup([tour({ ways: 'invalid' as never })]),
            toBackup([
                tour({
                    route: route({
                        coords: [
                            [999, 47, 400],
                            [15, 47, 400],
                        ],
                    }),
                }),
            ]),
        ])
            expect(() => parseBackup(bad)).toThrow(/Backup/)
    })
    it('persists valid viewports and ignores corrupt values', () => {
        localStorage.removeItem('viewport')
        expect(loadViewport()).toBeNull()
        saveViewport({ center: [11.5, 48.1], zoom: 12 })
        expect(loadViewport()).toEqual({ center: [11.5, 48.1], zoom: 12 })
        localStorage.setItem('viewport', '{"center":[999,0],"zoom":12}')
        expect(loadViewport()).toBeNull()
    })
})

describe('stats', () => {
    const rider = { ftp: 200, weight: 75 }
    const tours = [
        tour({ rides: ['2026-03-01', '2025-12-31'] }),
        tour({ id: 'b', typeId: 'gravel', rides: ['2026-03-15'], route: route({ distance: 30_000, surface: {} }) }),
        tour({ id: 'c' }),
    ]
    const rides = ridesOf(tours, rider)
    it('counts every ride of a tour, not planned tours', () => {
        expect(rides.map(r => r.date)).toEqual(['2025-12-31', '2026-03-01', '2026-03-15'])
        expect(yearsOf(rides)).toEqual([2026, 2025])
        expect(totals(rides)).toMatchObject({ rides: 3, distance: 50_000, ascend: 300 })
    })
    it('groups by month and type', () => {
        const year = rides.filter(r => r.date.startsWith('2026'))
        expect(byMonth(year)[2].distance).toBe(40_000)
        expect(byMonth(year)[11].rides).toBe(0)
        expect(byType(rides).map(t => t.typeId)).toEqual(['gravel', 'tour'])
    })
    it('counts imported tracks as unknown surface', () => {
        expect(surfaceMix(rides)).toEqual({ paved: 16_000, unpaved: 4000, unknown: 30_000 })
    })
})

it('adds up the year day by day and stops today', async () => {
    const { runningTotal } = await import('../src/lib/stats')
    const rides = ridesOf([tour({ rides: ['2026-01-02', '2026-01-04', '2025-01-01'] })], { ftp: 200, weight: 75 })
    expect(runningTotal(rides, 2026, 'distance', '2026-01-05')).toEqual([0, 10_000, 10_000, 20_000, 20_000])
    expect(runningTotal(rides, 2025, 'ascend', '2026-01-05')).toHaveLength(365)
    expect(runningTotal(rides, 2024, 'ascend', '2026-01-05')).toHaveLength(366)
})

it('reads the way preference of older tours', async () => {
    const { storedWays } = await import('../src/lib/store')
    expect([storedWays({}), storedWays({ quiet: true }), storedWays({ quiet: true, ways: 'side' })]).toEqual([
        'any',
        'quiet',
        'side',
    ])
})
