import along from '@turf/along'
import { lineString } from '@turf/helpers'
import length from '@turf/length'
import simplify from '@turf/simplify'
import type { Position } from 'geojson'
import { waysOf, type WaysId } from './rideTypes'
import { metres, type Point2, type RouteRequest } from './routing'

/** One pen stroke. A stroke with a single point is a tap: a place the route has to visit. */
export type Stroke = Point2[]

/** The single slider: 0 = follow good roads, 100 = hug my line. The closer the waypoints, the closer the route. */
export function fidelityToParams(fidelity: number) {
    const t = Math.min(1, Math.max(0, fidelity / 100))
    const lerp = (a: number, b: number) => a + (b - a) * t
    return {
        waypointKm: lerp(6, 1.3),
        minWaypoints: Math.round(lerp(4, 9)),
        simplifyMeters: Math.round(lerp(70, 20)),
    }
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6
const toPoint = (p: Position): Point2 => [round6(p[0]), round6(p[1])]

export const isFreehand = (strokes: Stroke[]) => strokes.some(s => s.length > 1)

/** Joins the strokes; ends drawn close together become an exact loop. */
export function joinStrokes(strokes: Stroke[]): Point2[] {
    const line = strokes.flat().filter((p, i, all) => i === 0 || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1])
    if (line.length < 4 || !isFreehand(strokes)) return line
    const total = length(lineString(line)) * 1000
    const gap = metres(line[0], line[line.length - 1])
    return gap > 0 && gap < Math.min(400, total * 0.05) ? [...line, line[0]] : line
}

/** Turns strokes into a routing request, or null while there is not enough to route. */
export function planSketch(
    strokes: Stroke[],
    fidelity: number,
    typeId: string,
    ways: WaysId = 'any',
): RouteRequest | null {
    const extraCosts = [waysOf(ways).costs]
    const line = joinStrokes(strokes)
    if (line.length < 2) return null
    // taps only: the user named exact places, so visit them and do not constrain the way in between
    if (!isFreehand(strokes)) return { points: line, typeId, flexible: false, extraCosts }

    const p = fidelityToParams(fidelity)
    const simple = simplify(lineString(line), { tolerance: p.simplifyMeters / 111_320, highQuality: true })
    const total = length(simple)
    const count = Math.max(p.minWaypoints, Math.ceil(total / p.waypointKm) + 1)
    const points = Array.from({ length: count }, (_, i) =>
        toPoint(along(simple, (total * i) / (count - 1)).geometry.coordinates),
    )
    points[0] = toPoint(line[0])
    points[points.length - 1] = toPoint(line[line.length - 1])
    return {
        points,
        typeId,
        flexible: true,
        extraCosts,
    }
}
