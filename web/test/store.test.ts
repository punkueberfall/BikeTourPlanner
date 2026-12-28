import { describe, expect, it } from 'vitest'
import type { Point3, Route } from '../src/lib/routing'
import { sameRoute, savePlanned, type Tour } from '../src/lib/store'

const route = (coords: Point3[]): Route => ({ coords, distance: 3000, ascend: 40, descend: 40 }) as Route

// mirrored: equal totals, endpoints and sample count, but one goes north and the other south
const north = route([
    [15, 47, 500],
    [15.01, 47.01, 540],
    [15.02, 47, 500],
])
const south = route([
    [15, 47, 500],
    [15.01, 46.99, 540],
    [15.02, 47, 500],
])

const tour = (id: string, r: Route, rides: string[] = []): Tour => ({
    id,
    name: id,
    createdAt: '2026-01-01T00:00:00.000Z',
    typeId: 'road',
    strokes: [],
    fidelity: 50,
    rides,
    route: r,
})

describe('saving over a tour', () => {
    const ridden: Tour = { ...tour('old', north, ['2026-05-01']), rideChanges: { '2026-05-01': '2026-05-01' } }

    it('tells mirrored routes apart and ignores metadata', () => {
        expect(sameRoute(north, south)).toBe(false)
        expect(sameRoute(north, { ...structuredClone(north), placeNames: { a: 'Graz' } })).toBe(true)
    })

    it('keeps the rides on the original geometry when the route changed', () => {
        const result = savePlanned([ridden], 'old', tour('new', south))
        expect(result.forked).toBe(true)
        expect(result.tour.id).toBe('new')
        expect(result.tours).toEqual([ridden, tour('new', south)])
    })

    it('replaces the tour on a metadata-only edit and keeps its history', () => {
        const result = savePlanned([ridden], 'old', { ...tour('new', structuredClone(north)), name: 'Renamed' })
        expect(result.forked).toBe(false)
        expect(result.tours).toEqual([result.tour])
        expect(result.tour).toMatchObject({
            id: 'old',
            name: 'Renamed',
            rides: ridden.rides,
            rideChanges: ridden.rideChanges,
        })
    })

    it('replaces a tour that was never ridden', () => {
        const result = savePlanned([tour('old', north)], 'old', tour('new', south))
        expect(result.tours).toEqual([tour('old', south)].map(t => ({ ...t, name: 'new' })))
    })

    it('keeps the ridden elevation profile when only the elevations differ', () => {
        // same ground track and totals: over a hill (500, 540, 500) against through a dip (500, 460, 500)
        const dip = route(north.coords.map(([lon, lat, ele]) => [lon, lat, 1000 - ele]))
        const original = structuredClone(ridden)
        const result = savePlanned([ridden], 'old', tour('new', dip))
        expect(result.forked).toBe(true)
        expect(result.tours).toEqual([original, tour('new', dip)])
    })
})
