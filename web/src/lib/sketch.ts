import along from '@turf/along'
import buffer from '@turf/buffer'
import { lineString } from '@turf/helpers'
import length from '@turf/length'
import simplify from '@turf/simplify'
import type { Position } from 'geojson'
import { waysOf, type WaysId } from './rideTypes'
import { metres, type Corridor, type Point2, type RouteRequest } from './routing'

/** One pen stroke. A stroke with a single point is a tap: a place the route has to visit. */
export type Stroke = Point2[]

export interface FidelityParams {
    corridorMeters: number
    outsidePenalty: number
    waypointCount: number
    distanceInfluence: number
    simplifyMeters: number
}

/** The single slider: 0 = follow good roads, 100 = hug my line. */
export function fidelityToParams(fidelity: number): FidelityParams {
    const t = Math.min(1, Math.max(0, fidelity / 100))
    const lerp = (a: number, b: number) => a + (b - a) * t
    return {
        corridorMeters: Math.round(lerp(1500, 150)),
        outsidePenalty: Number(lerp(0.3, 0.02).toFixed(3)),
        waypointCount: Math.round(lerp(4, 9)),
        distanceInfluence: Math.round(lerp(15, 100)),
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

export function buildCorridor(line: Position[], widthMeters: number): Corridor {
    const area = buffer(lineString(line), widthMeters / 1000, { units: 'kilometers', steps: 8 })
    if (!area) throw new Error('corridor is empty')
    const ring = (r: Position[]) => r.map(toPoint)
    const geometry =
        area.geometry.type === 'Polygon'
            ? { type: 'Polygon' as const, coordinates: area.geometry.coordinates.map(ring) }
            : { type: 'MultiPolygon' as const, coordinates: area.geometry.coordinates.map(p => p.map(ring)) }
    return { type: 'Feature', id: 'corridor', properties: {}, geometry }
}

/** Turns strokes into a routing request, or null while there is not enough to route. */
export function planSketch(strokes: Stroke[], fidelity: number, typeId: string, ways: WaysId = 'any'): RouteRequest | null {
    const extraRules = waysOf(ways).rules
    const line = joinStrokes(strokes)
    if (line.length < 2) return null
    // taps only: the user named exact places, so visit them and do not constrain the way in between
    if (!isFreehand(strokes)) return { points: line, typeId, flexible: false, extraRules }

    const p = fidelityToParams(fidelity)
    const simple = simplify(lineString(line), { tolerance: p.simplifyMeters / 111_320, highQuality: true })
    const total = length(simple)
    const points = Array.from({ length: p.waypointCount }, (_, i) =>
        toPoint(along(simple, (total * i) / (p.waypointCount - 1)).geometry.coordinates),
    )
    points[0] = toPoint(line[0])
    points[points.length - 1] = toPoint(line[line.length - 1])
    return {
        points,
        typeId,
        flexible: true,
        extraRules,
        distanceInfluence: p.distanceInfluence,
        corridor: { area: buildCorridor(simple.geometry.coordinates, p.corridorMeters), penalty: p.outsidePenalty },
    }
}
