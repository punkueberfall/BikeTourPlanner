// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain ESM server module in nas/
import { validatePayload } from '../../nas/sync.mjs'
import { fromGpx, toGpx } from '../src/lib/gpx'
import { ridesOf, totals } from '../src/lib/stats'
import { isTour, parseBackup, toBackup, type Tour } from '../src/lib/store'
import { parseSyncPayload } from '../src/lib/sync'
import { route, tour } from './helpers'

const gpx = `<gpx xmlns="http://www.topografix.com/GPX/1/1">
<trk><name>Testfahrt</name>
  <trkseg>
    <trkpt lat="47" lon="15"><ele>410</ele><time>2026-07-04T12:00:00</time></trkpt>
    <trkpt lat="47.001" lon="15"><ele>420</ele></trkpt>
  </trkseg>
  <trkseg>
    <trkpt lat="48" lon="15"><ele>2160</ele><time>2026-07-04T13:00:00</time></trkpt>
    <trkpt lat="48.001" lon="15"><ele>2140</ele></trkpt>
  </trkseg>
</trk>
<trk>
  <trkseg>
    <trkpt lat="46" lon="15"><ele>882</ele><time>2026-07-05T12:00:00</time></trkpt>
    <trkpt lat="46.001" lon="15"><ele>882</ele></trkpt>
  </trkseg>
</trk>
</gpx>`

describe('GPX import across discontinuities', () => {
    it('imports each segment and track separately, including in statistics and GPX re-export', () => {
        const segments = fromGpx(gpx, 'Aufzeichnung')
        expect(segments.map(segment => segment.name)).toEqual([
            'Testfahrt (1/3)',
            'Testfahrt (2/3)',
            'Aufzeichnung (3/3)',
        ])

        const rides = ridesOf(
            segments.map(({ name, date, route }, i) => tour({ id: String(i), name, route, rides: date ? [date] : [] })),
            { ftp: 200, weight: 75 },
        )
        expect(totals(rides).distance).toBeCloseTo(333.6, 0)
        expect(totals(rides).ascend).toBe(10)
        expect(segments.map(segment => segment.route.descend)).toEqual([0, 20, 0])

        for (const [i, segment] of segments.entries()) {
            const [reimported, ...others] = fromGpx(toGpx(segment.name, segment.route.coords), 'Datei')
            expect(others).toEqual([])
            expect(reimported.route.coords).toEqual(segment.route.coords)
            expect(reimported.route.distance).toBeCloseTo(111.2, 0)
            expect(reimported.route.coords[0][1]).toBe([47, 48, 46][i])
        }
    })
})

describe('tour validation contract across browser and NAS', () => {
    const [unnamed] = fromGpx(gpx.replace('<name>Testfahrt</name>', ''), 'x'.repeat(250))
    const fixtures: [string, Tour, boolean][] = [
        ['name at 200 characters', tour({ name: 'x'.repeat(200) }), true],
        ['name at 201 characters', tour({ name: 'x'.repeat(201) }), false],
        ['GPX filename fallback', tour({ name: unnamed.name, route: unnamed.route }), true],
        ['ID at 128 characters', tour({ id: 'x'.repeat(128) }), true],
        ['ID at 129 characters', tour({ id: 'x'.repeat(129) }), false],
        ['unsafe ID', tour({ id: 'constructor' }), false],
        ['long type', tour({ typeId: 'x'.repeat(41) }), false],
        ['long date', tour({ createdAt: '2026-05-01' + 'x'.repeat(31) }), false],
        ['long place name', tour({ route: route({ placeNames: { key: 'x'.repeat(161) } }) }), false],
        ['too many strokes', tour({ strokes: Array.from({ length: 2001 }, () => []) }), false],
        [
            'ordered walking spans',
            tour({
                route: route({
                    walking: [
                        { from: 0, to: 150 },
                        { from: 150, to: 200 },
                    ],
                }),
            }),
            true,
        ],
        [
            'overlapping walking spans',
            tour({
                route: route({
                    walking: [
                        { from: 0, to: 150 },
                        { from: 149, to: 200 },
                    ],
                }),
            }),
            false,
        ],
        ['reversed walking span', tour({ route: route({ walking: [{ from: 150, to: 100 }] }) }), false],
        ['walking beyond the tour', tour({ route: route({ walking: [{ from: 0, to: 10_001 }] }) }), false],
    ]

    it.each(fixtures)('%s', (_, record, accepted) => {
        const payload = { version: 1, tours: [record], deleted: {} }
        expect(isTour(record)).toBe(accepted)
        expect(Boolean(parseSyncPayload(payload))).toBe(accepted)
        expect(Boolean(validatePayload(payload))).toBe(accepted)
        if (accepted) expect(parseBackup(toBackup([record]))).toEqual([record])
        else expect(() => parseBackup(toBackup([record]))).toThrow(/Eintrag 1/)
    })

    it('keeps the GPX name within limits and identifies invalid records in version 1 backups', () => {
        expect(unnamed.name).toMatch(/^x+ \(1\/3\)$/)
        expect(unnamed.name.length).toBeLessThanOrEqual(200)
        expect(() => parseBackup(toBackup([tour(), tour({ name: 'Unerlaubt', id: 'x'.repeat(129) })]))).toThrow(
            /Eintrag 2.*Unerlaubt/,
        )
    })

    it('rejects unknown and missing backup versions', () => {
        for (const version of [999, undefined]) {
            expect(() => parseBackup(JSON.stringify({ app: 'bike-tour-planner', version, tours: [tour()] }))).toThrow(
                /Backup-Version/,
            )
        }
    })
})
