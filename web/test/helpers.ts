import type { Point3, Route } from '../src/lib/routing'
import type { Tour } from '../src/lib/store'

/** A straight line east from Graz with the given elevations, one per 100 m. */
export function line(elevations: number[]): Point3[] {
    const degrees = 100 / (111_320 * Math.cos((47 * Math.PI) / 180))
    return elevations.map((e, i) => [15 + i * degrees, 47, e])
}

export const route = (over: Partial<Route> = {}): Route => ({
    coords: line([400, 400, 400]),
    distance: 10_000,
    ascend: 100,
    descend: 100,
    surface: { paved: 8000, unpaved: 2000 },
    facts: null,
    ...over,
})

export const tour = (over: Partial<Tour> = {}): Tour => ({
    id: 'a',
    name: 'Test',
    createdAt: '2026-05-01T10:00:00.000Z',
    typeId: 'tour',
    strokes: [[[15, 47]], [[15.1, 47]]],
    fidelity: 50,
    route: route(),
    rides: [],
    ...over,
})
