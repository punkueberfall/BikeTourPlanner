import { buildProfile, type WindConditions } from './profile'
import { AVOID_CLIMBS, AVOID_FLAT, rideType, waysOf, type Costs, type WaysId } from './rideTypes'
import { fetchRoute, metres, RoutingError, type Point2, type Point3, type Route } from './routing'
import { analyzeWind } from './weather'

export type Shape = 'loop' | 'oneway' | 'return'

export type Range = [min: number, max: number]

export interface Search {
    start: Point2
    typeId: string
    shape: Shape
    /** km */
    length: Range
    /** metres of climbing; the upper end may be Infinity */
    ascend: Range
    ways: WaysId
    /** optional live wind: optimizes loop/return routes for headwind out & tailwind home */
    wind?: WindConditions
}

export interface Suggestion {
    route: Route
    /** the points that produced the route, so that it stays editable */
    points: Point2[]
    heading: number
}

const RAD = Math.PI / 180

function offset(start: Point2, km: number, heading: number): Point2 {
    return [
        start[0] + (km * Math.sin(heading * RAD)) / (111.32 * Math.cos(start[1] * RAD)),
        start[1] + (km * Math.cos(heading * RAD)) / 111.32,
    ]
}

/** Waypoints for a route of the given air-line size (km) in one direction. `width` 1 is a round loop, less a narrow one. */
export function shapePoints(start: Point2, shape: Shape, size: number, heading: number, width = 1): Point2[] {
    if (shape === 'oneway') return [start, offset(start, size, heading)]
    if (shape === 'return') return [start, offset(start, size / 2, heading), start]
    // four corners of an ellipse that passes through the start
    const long = size / (Math.PI * (1 + width))
    const centre = offset(start, long, heading)
    return [
        start,
        offset(centre, long * width, heading - 90),
        offset(centre, long, heading),
        offset(centre, long * width, heading + 90),
        start,
    ]
}

const middle = ([min, max]: Range) => (min + max) / 2
/** How far a value lies outside the range, 0 = inside. */
const outside = (value: number, [min, max]: Range) => Math.max(0, min - value, value - max)
const lengthMiss = (route: Route, { length }: Search) => outside(route.distance / 1000, length) / middle(length)

export const fits = (route: Route, search: Search) =>
    lengthMiss(route, search) === 0 && outside(route.ascend, search.ascend) === 0

/** Share of the route that runs over a road it has already used, 0..1. */
export function retraced(coords: Point3[]): number {
    const seen = new Set<string>()
    let [again, total] = [0, 0]
    for (let i = 1; i < coords.length; i++) {
        const length = metres(coords[i - 1], coords[i])
        const key = [coords[i - 1], coords[i]]
            .map(c => `${c[0]},${c[1]}`)
            .sort()
            .join()
        if (seen.has(key)) again += length
        seen.add(key)
        total += length
    }
    return total ? again / total : 0
}

/**
 * Wind penalty for route discovery (0 = ideal tailwind finish, higher = headwind finish).
 * For loops & out-and-backs, heading INTO the wind first gives a tailwind return leg.
 * For one-way routes, pure tailwind is preferred.
 */
export function windPenalty(route: Route, search: Search): number {
    const wind = search.wind
    if (!wind || wind.speedMs < 1.5 || route.coords.length < 2) return 0
    const profile = buildProfile(route.coords, route.distance)
    const analysis = analyzeWind(profile, wind)
    const scale = Math.min(1.5, wind.speedMs / 5)
    if (search.shape === 'oneway') {
        const avgHw = (analysis.firstHalfHeadwindMs + analysis.secondHalfHeadwindMs) / 2
        // normalize -speedMs..+speedMs into 0..2
        return ((avgHw / wind.speedMs + 1) / 2) * 2.5 * scale
    }
    // Loop / return: reward headwind first (+firstHalf) and tailwind home (-secondHalf)
    const desired = (analysis.firstHalfHeadwindMs - analysis.secondHalfHeadwindMs) / (2 * wind.speedMs) // -1..+1
    return (1 - desired) * 1.4 * scale
}

export function score(route: Route, search: Search): number {
    const type = rideType(search.typeId)
    return (
        lengthMiss(route, search) * 5 +
        (outside(route.ascend, search.ascend) / Math.max(150, route.ascend)) * 3 +
        // a short way out and back to the start is fine
        (search.shape === 'loop' ? Math.max(0, retraced(route.coords) - 0.05) * 3 : 0) +
        (route.facts ? type.mismatch(route.facts) + waysOf(search.ways).mismatch(route.facts) : 0) +
        windPenalty(route, search)
    )
}

/** Best first, skipping routes that leave in nearly the same direction as a better one. */
export function pickDiverse(found: Suggestion[], search: Search, count: number): Suggestion[] {
    const sorted = [...found].sort((a, b) => score(a.route, search) - score(b.route, search))
    const picked: Suggestion[] = []
    for (const s of sorted) {
        const apart = picked.every(p => Math.abs(((p.heading - s.heading + 540) % 360) - 180) >= 45)
        if (apart && picked.length < count) picked.push(s)
    }
    return picked
}

function climbCosts(search: Search): Costs[] {
    const [min, max] = search.ascend.map(metres => metres / middle(search.length))
    return min > 16 ? [AVOID_FLAT] : max < 7 ? [AVOID_CLIMBS] : []
}

const HEADINGS = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330]
/** roads are about this much longer than the straight line between waypoints */
const DETOUR = 1.3
/** Keep concurrent BRouter requests well below its 64-thread cap and friendly to a 1 GB NAS container. */
export const MAX_CONCURRENCY = 6

/** Runs tasks with bounded concurrency, preserving settled results and reporting progress. */
export async function runPool<T>(
    tasks: (() => Promise<T>)[],
    limit: number,
    signal?: AbortSignal,
    onProgress?: (done: number, total: number) => void,
): Promise<PromiseSettledResult<T>[]> {
    const results: PromiseSettledResult<T>[] = new Array(tasks.length)
    let next = 0
    let done = 0
    const worker = async () => {
        while (next < tasks.length) {
            if (signal?.aborted) return
            const idx = next++
            try {
                results[idx] = { status: 'fulfilled', value: await tasks[idx]() }
            } catch (reason) {
                results[idx] = { status: 'rejected', reason }
            }
            done++
            onProgress?.(done, tasks.length)
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker))
    return results.filter(Boolean)
}

/** Tries every direction, corrects each one towards the wanted length, and returns the best matches. Routes outside the limits only come when none fits. */
export async function suggest(
    search: Search,
    signal?: AbortSignal,
    onProgress?: (done: number, total: number) => void,
): Promise<Suggestion[]> {
    const extraCosts = [...climbCosts(search), waysOf(search.ways).costs]
    const [min, max] = search.length
    // a wide range gets a shorter and a longer try in every direction
    const targets =
        max - min > middle(search.length) * 0.25
            ? [min * 0.75 + max * 0.25, min * 0.25 + max * 0.75]
            : [middle(search.length)]
    const attempt = async (heading: number, width: number, target: number): Promise<Suggestion | null> => {
        let size = target / DETOUR
        let best: Suggestion | null = null
        for (let round = 0; round < 3; round++) {
            const points = shapePoints(search.start, search.shape, size, heading, width)
            const route = await fetchRoute(
                { points, typeId: search.typeId, flexible: search.shape === 'loop', extraCosts },
                signal,
            )
            const km = route.distance / 1000
            if (!best || Math.abs(km - target) < Math.abs(best.route.distance / 1000 - target))
                best = { route, points, heading }
            if (km >= min && km <= max) break
            // a waypoint in a lake sends the route all the way around it; shorter tries rarely help and are slow
            if (km > target * 2) break
            size *= Math.min(1.8, Math.max(0.5, target / Math.max(km, 0.1)))
        }
        return best
    }
    // narrow loops can stay in a valley where round ones have to cross the hills
    const widths = search.shape === 'loop' ? [1, 0.3] : [1]
    const tasks = targets.flatMap(t => widths.flatMap(w => HEADINGS.map(h => () => attempt(h, w, t))))
    onProgress?.(0, tasks.length)
    const results = await runPool(tasks, MAX_CONCURRENCY, signal, onProgress)
    signal?.throwIfAborted()
    // a direction may lead out of the map; a server that is down fails all of them
    const offline = results.find(r => r.status === 'rejected' && r.reason instanceof RoutingError && r.reason.offline)
    const found = results.flatMap(r => (r.status === 'fulfilled' && r.value ? [r.value] : []))
    if (!found.length && offline) throw (offline as PromiseRejectedResult).reason
    const usable = found.filter(s => lengthMiss(s.route, search) < 0.35)
    const exact = usable.filter(s => fits(s.route, search))
    return pickDiverse(exact.length ? exact : usable, search, 4)
}
