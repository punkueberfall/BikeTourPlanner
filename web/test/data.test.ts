// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { climbing, fromGpx, toGpx } from '../src/lib/gpx'
import { byMonth, byType, ridesOf, runningTotal, surfaceMix, totals, yearsOf } from '../src/lib/stats'
import {
    changeTours,
    editTour,
    loadTourSnapshot,
    loadTours,
    loadViewport,
    parseBackup,
    saveSyncUser,
    saveViewport,
    toBackup,
} from '../src/lib/store'
import { metres } from '../src/lib/routing'
import { addTours } from '../src/lib/sync'
import { line, route, tour } from './helpers'

describe('GPX', () => {
    it('round-trips a route with awkward characters in the name', () => {
        const coords = line([400, 420, 440])
        const [back] = fromGpx(toGpx('Graz & <Gleisdorf> "Ost"', coords), 'x')
        expect(back.name).toBe('Graz & <Gleisdorf> "Ost"')
        expect(back.route.coords).toEqual(coords)
        expect(back.date).toBeNull()
        expect(back.route.distance).toBeCloseTo(200, 0)
    })
    it('reads the date of a recorded ride and fills missing elevations', () => {
        const xml = `<gpx><trk><trkseg><trkpt lat="47" lon="15"><ele>400</ele><time>2026-07-04T10:00:00Z</time></trkpt><trkpt lat="47.1" lon="15"/></trkseg></trk></gpx>`
        const [t] = fromGpx(xml, 'Datei')
        expect(t).toMatchObject({ name: 'Datei', date: '2026-07-04' })
        expect(t.route.coords[1][2]).toBe(400)
    })
    it('rejects broken files', () => {
        const points = ['', '', '<ele>400</ele>', '', '<ele>420</ele>']
        const gaps = points.map((e, i) => `<trkpt lat="47.${i}" lon="15">${e}</trkpt>`).join('')
        const [{ route }] = fromGpx(`<gpx><trk><trkseg>${gaps}</trkseg></trk></gpx>`, 'x')
        expect(route.coords.map(c => c[2])).toEqual([400, 400, 400, 400, 420])
        expect(route.ascend).toBe(20)
        expect(() => fromGpx('<gpx>', 'x')).toThrow(/GPX/)
        expect(() => fromGpx('<gpx/>', 'x')).toThrow(/keine Strecke/)
    })
    it('thins a recording but keeps its ends, distance and climbing', () => {
        // a point every 5 m, 20 km in all, up and down by 100 m
        const coords = Array.from({ length: 4001 }, (_, i): [number, number, number] => [
            15,
            47 + i * 4.4966e-5,
            500 + 100 * Math.sin(i / 100),
        ])
        const [{ route: back }] = fromGpx(toGpx('x', coords), 'x')
        expect(back.coords.length).toBeLessThan(1000)
        expect([back.coords[0][1], back.coords.at(-1)![1]]).toEqual([coords[0][1], coords.at(-1)![1]])
        const full = coords.slice(1).reduce((sum, c, i) => sum + metres(coords[i], c), 0)
        expect(back.distance).toBeCloseTo(full, 3)
        expect(back.ascend).toBeGreaterThan(1200)
        const gaps = back.coords.slice(1).map((c, i) => metres(back.coords[i], c))
        expect(Math.max(...gaps)).toBeLessThan(35)
    })
    it('ignores GPS noise in the climbing', () => {
        expect(climbing(line([400, 402, 400, 403, 450, 448, 400]))).toEqual({ ascend: 50, descend: 50 })
    })
    it('ignores empty coordinates and does not log the file creation date as a ride', () => {
        const xml = `<gpx><metadata><time>2026-08-09T07:00:00Z</time></metadata><trk><trkseg>
            <trkpt lat="" lon=""><ele></ele></trkpt>
            <trkpt lat="47.0" lon="15.0"><ele>400</ele></trkpt>
            <trkpt lat="47.1" lon="15.0"><ele></ele></trkpt>
        </trkseg></trk></gpx>`
        const [t] = fromGpx(xml, 'Datei')
        expect(t.route.coords).toEqual([
            [15, 47, 400],
            [15, 47.1, 400],
        ])
        expect(t.date).toBeNull()
    })
    it('counts only recorded tracks in year totals, using the first valid point time', () => {
        const metadata = '<metadata><time>2025-08-09T12:00:00</time></metadata>'
        const [plan] = fromGpx(
            `<gpx>${metadata}<rte>
                <rtept lat="47" lon="15"><time>2025-08-10T12:00:00</time></rtept>
                <rtept lat="48" lon="15"/>
            </rte></gpx>`,
            'Plan',
        )
        expect(plan.date).toBeNull()
        const [ride] = fromGpx(
            `<gpx>${metadata}<trk><trkseg>
                <trkpt lat="" lon=""><time>2024-07-01T12:00:00</time></trkpt>
                <trkpt lat="47" lon="15"><time>invalid</time></trkpt>
                <trkpt lat="47.1" lon="15"><time>2026-07-04T12:00:00</time></trkpt>
            </trkseg></trk></gpx>`,
            'Fahrt',
        )
        expect(ride.date).toBe('2026-07-04')
        const tours = [plan, ride].map(({ date, route }) => tour({ route, rides: date ? [date] : [] }))
        const rides = ridesOf(tours, { ftp: 200, weight: 75 })
        expect(yearsOf(rides)).toEqual([2026])
        expect(runningTotal(rides, 2025, 'distance', '2026-12-31').at(-1)).toBe(0)
        expect(runningTotal(rides, 2026, 'distance', '2026-12-31').at(-1)).toBe(ride.route.distance)
    })
    it('does not use extension timestamps as recording times', () => {
        const [track] = fromGpx(
            `<gpx><trk><trkseg>
                <trkpt lat="47" lon="15"><extensions><time>2025-08-09T12:00:00</time></extensions></trkpt>
                <trkpt lat="48" lon="15"/>
            </trkseg></trk></gpx>`,
            'Plan',
        )
        expect(track.date).toBeNull()
    })
})

describe('store', () => {
    it('saves, updates and deletes', async () => {
        await changeTours(() => [tour(), tour({ id: 'b', createdAt: '2026-06-01T10:00:00.000Z' })])
        expect((await loadTours()).map(t => t.id)).toEqual(['b', 'a'])
        const left = await changeTours(all => all.filter(t => t.id === 'a').map(t => ({ ...t, name: 'Neu' })))
        expect(left.map(t => t.name)).toEqual(['Neu'])
        expect(await loadTours()).toEqual(left)
    })
    it('keeps the rides that two tabs add at the same time', async () => {
        await changeTours(() => [tour()])
        const ride = (day: string) =>
            changeTours(all => all.map(t => editTour(t, { ...t, rides: [...t.rides, day].sort() })))
        await Promise.all([ride('2026-12-01'), ride('2026-12-20')])
        expect((await loadTours())[0].rides).toEqual(['2026-12-01', '2026-12-20'])
    })
    it('writes nothing when a change fails', async () => {
        await changeTours(() => [tour()])
        await expect(
            changeTours(() => {
                throw new Error('x')
            }),
        ).rejects.toBeTruthy()
        expect(await loadTours()).toHaveLength(1)
    })
    it('keeps the tours of two accounts apart, the first one keeps what was there before', async () => {
        await changeTours(() => [tour({ id: 'anna' })])
        saveSyncUser('anna@example.com')
        await changeTours((tours, deleted) => {
            deleted.x = '2026-12-01T10:00:00.000Z'
            return tours
        })
        expect((await loadTours()).map(t => t.id)).toEqual(['anna'])
        saveSyncUser('ben@example.com')
        expect(await loadTourSnapshot()).toEqual({ tours: [], deleted: {} })
        await changeTours(() => [tour({ id: 'ben' })])
        saveSyncUser('anna@example.com')
        expect((await loadTours()).map(t => t.id)).toEqual(['anna'])
        expect(Object.keys((await loadTourSnapshot()).deleted)).toEqual(['x'])
        localStorage.clear()
    })
    it('adds a backup without losing newer data', () => {
        const old = tour({ name: 'Alt', rides: ['2026-05-02'] })
        const stored = [
            editTour(old, { ...old, name: 'Neu', rides: ['2026-05-02', '2026-12-20'] }, '2026-12-20T10:00:00.000Z'),
            tour({ id: 'same' }),
        ]
        const deleted = { gone: '2026-12-01T10:00:00.000Z' }
        const now = '2026-12-26T10:00:00.000Z'
        const backup = [old, tour({ id: 'same' }), tour({ id: 'gone' }), tour({ id: 'new' })]
        const { tours, count } = addTours(stored, backup, deleted, now)
        expect(tours[0]).toMatchObject({ name: 'Neu', rides: ['2026-05-02', '2026-12-20'] })
        expect(count).toEqual({ added: 2, merged: 0, same: 2 })
        // a restored tour has to be newer than its deletion, others keep their age
        expect(tours.slice(2).map(t => t.updatedAt)).toEqual([now, undefined])
        expect(deleted).toEqual({})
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
        localStorage.removeItem('guest:viewport')
        expect(loadViewport()).toBeNull()
        saveViewport({ center: [11.5, 48.1], zoom: 12 })
        expect(loadViewport()).toEqual({ center: [11.5, 48.1], zoom: 12 })
        localStorage.setItem('guest:viewport', '{"center":[999,0],"zoom":12}')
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

it('adds up the year day by day and stops today', () => {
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
