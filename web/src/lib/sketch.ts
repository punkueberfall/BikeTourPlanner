import along from '@turf/along'
import { lineString } from '@turf/helpers'
import length from '@turf/length'
import simplify from '@turf/simplify'
import type { Position } from 'geojson'
import { waysOf, type WaysId } from './rideTypes'
import { metres, type Point2, type Point3, type RouteRequest, type Stop } from './routing'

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

/** Moves a stroke/waypoint from `from` to `to`, returning a new array. */
export function reorderStrokes(strokes: Stroke[], from: number, to: number): Stroke[] {
    if (from === to || from < 0 || to < 0 || from >= strokes.length || to >= strokes.length) return strokes
    const next = [...strokes]
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    return next
}

/**
 * Finds the insertion index (`1..strokes.length-1`) for a new waypoint dragged from `target`
 * on the routed yellow line in tap-to-route mode.
 */
export function routeInsertIndex(
    route: Point3[],
    stops: Stop[] | undefined,
    strokes: Stroke[],
    target: Point2,
): number {
    if (strokes.length < 2 || route.length < 2) return strokes.length
    let bestK = 0
    let bestD = Infinity
    for (let k = 0; k < route.length; k++) {
        const d = metres(route[k], target)
        if (d < bestD) {
            bestD = d
            bestK = k
        }
    }
    const cum = [0]
    for (let k = 1; k < route.length; k++) cum.push(cum[k - 1] + metres(route[k - 1], route[k]))
    const total = cum[cum.length - 1] || 1
    if (stops && stops.length === strokes.length) {
        const scale = (stops[stops.length - 1]?.at || total) / total
        const atM = cum[bestK] * scale
        for (let i = 1; i < stops.length; i++) {
            if (stops[i].at >= atM) return i
        }
        return strokes.length - 1
    }
    // Fallback without stops: match each waypoint progressively along the route
    let from = 0
    for (let i = 1; i < strokes.length; i++) {
        const wp = strokes[i][0]
        let nearest = from
        for (let k = from; k < route.length; k++) {
            if (metres(route[k], wp) < metres(route[nearest], wp)) nearest = k
        }
        from = nearest
        if (nearest >= bestK) return i
    }
    return strokes.length - 1
}

/**
 * Smoothly pulls a freehand/suggested stroke around `origin` toward `to` when the user
 * drags the yellow route line on the map.
 */
export function bendFreehandStrokes(strokes: Stroke[], origin: Point2, to: Point2): Stroke[] {
    let bestSi = -1
    let bestVi = -1
    let bestD = Infinity
    for (let si = 0; si < strokes.length; si++) {
        const s = strokes[si]
        if (s.length < 2) continue
        for (let vi = 0; vi < s.length; vi++) {
            const d = metres(s[vi], origin)
            if (d < bestD) {
                bestD = d
                bestSi = si
                bestVi = vi
            }
        }
    }
    if (bestSi < 0) return strokes
    const targetStroke = strokes[bestSi]
    const n = targetStroke.length
    const dx = to[0] - targetStroke[bestVi][0]
    const dy = to[1] - targetStroke[bestVi][1]
    const span = Math.max(2, Math.round(n * 0.12))
    const bent: Stroke = targetStroke.map((p, i) => {
        // Keep exact start/end anchored unless dragged right at an end
        if ((i === 0 && bestVi > 0) || (i === n - 1 && bestVi < n - 1)) return p
        const dist = Math.abs(i - bestVi)
        if (dist > span) return p
        const w = 0.5 * (1 + Math.cos((Math.PI * dist) / (span + 1)))
        return [round6(p[0] + dx * w), round6(p[1] + dy * w)]
    })
    return strokes.map((s, si) => (si === bestSi ? bent : s))
}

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
