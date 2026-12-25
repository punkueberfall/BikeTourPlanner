import type { Feature, MultiPolygon, Polygon } from 'geojson'
import { rideType, type RouteFacts, type Rule } from './rideTypes'

/** [lon, lat, elevation in m] */
export type Point3 = [number, number, number]
export type Point2 = [number, number]
export type Corridor = Feature<Polygon | MultiPolygon>

export interface Route {
    coords: Point3[]
    /** metres */
    distance: number
    ascend: number
    descend: number
    /** metres per category; empty for imported tracks */
    surface: Record<string, number>
    facts: RouteFacts | null
    /** the places the user tapped, in riding order */
    stops?: Stop[]
}

export interface Stop {
    point: Point2
    /** nearest street name, empty when there is none */
    name: string
    /** metres from the start */
    at: number
}

export interface RouteRequest {
    points: Point2[]
    typeId: string
    /** interior points only shape the route and may be moved to avoid dead ends */
    flexible: boolean
    distanceInfluence?: number
    corridor?: { area: Corridor; penalty: number }
    extraRules?: Rule[]
}

type Detail = [from: number, to: number, value: string]
interface GhPath {
    distance: number
    ascend: number
    descend: number
    points: { coordinates: Point3[] }
    snapped_waypoints: { coordinates: Point3[] }
    details: Record<'surface' | 'road_class' | 'bike_network' | 'bike_road_access', Detail[]> & {
        street_name: [from: number, to: number, value: string | null][]
    }
}

export class RoutingError extends Error {
    readonly offline: boolean
    constructor(message: string, offline = false) {
        super(message)
        this.offline = offline
    }
}

const RAD = Math.PI / 180
/** Metres between two points; flat-earth is accurate to well under 1 % at route-segment length. */
export function metres(a: ArrayLike<number>, b: ArrayLike<number>): number {
    return Math.hypot((a[0] - b[0]) * Math.cos(((a[1] + b[1]) / 2) * RAD), a[1] - b[1]) * 111_320
}

const PAVED = new Set(['asphalt', 'paved', 'concrete', 'paving_stones', 'cobblestone'])
const UNPAVED = new Set(['unpaved', 'compacted', 'fine_gravel', 'gravel', 'ground', 'dirt', 'grass', 'sand', 'wood'])

async function request(req: RouteRequest, points: Point2[], signal?: AbortSignal): Promise<GhPath> {
    const priority: Rule[] = [...rideType(req.typeId).rules, ...(req.extraRules ?? [])]
    if (req.corridor) priority.push({ if: '!in_corridor', multiply_by: String(req.corridor.penalty) })
    let response: Response
    try {
        response = await fetch('/gh/route', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            redirect: 'manual',
            signal,
            body: JSON.stringify({
                points,
                profile: 'bike',
                points_encoded: false,
                elevation: true,
                instructions: false,
                'ch.disable': true,
                details: ['surface', 'road_class', 'bike_network', 'bike_road_access', 'street_name'],
                custom_model: {
                    distance_influence: req.distanceInfluence ?? 40,
                    priority,
                    ...(req.corridor && { areas: { type: 'FeatureCollection', features: [req.corridor.area] } }),
                },
            }),
        })
    } catch (e) {
        if (signal?.aborted) throw e
        throw new RoutingError('Der Routing-Server ist nicht erreichbar.', true)
    }
    // GraphHopper never redirects, but a login in front of the app does once the session is over. Only a page
    // load that skips the service worker reaches that login; nginx sends it back here, and the draft is saved.
    if (response.type === 'opaqueredirect') {
        location.href = '/gh/login'
        throw new RoutingError('Deine Anmeldung ist abgelaufen.', true)
    }
    const body = await response.json().catch(() => null)
    if (response.ok && body?.paths?.[0]) return body.paths[0]
    // the dev/preview proxy answers 5xx without a JSON body when GraphHopper is down
    if (response.status >= 500 && !body) throw new RoutingError('Der Routing-Server ist nicht erreichbar.', true)
    throw new RoutingError(translate(body?.message ?? ''))
}

function translate(message: string): string {
    if (/out of bounds/i.test(message)) return 'Das liegt außerhalb der geladenen Karte (Steiermark).'
    if (/cannot find point/i.test(message)) return 'Hier ist kein befahrbarer Weg in der Nähe.'
    if (/connection between/i.test(message)) return 'Zwischen diesen Punkten gibt es keine durchgehende Radverbindung.'
    return 'Hier lässt sich keine Strecke berechnen. Zeichne näher an Straßen oder Wegen.'
}

/** Length of the out-and-back detour at each waypoint, and the junction where it starts. */
export function findSpurs(coords: Point3[], snapped: Point3[]): { length: number; junction: Point3 }[] {
    const same = (a: Point3, b: Point3) => a[0] === b[0] && a[1] === b[1]
    let from = 0
    return snapped.map((w, i) => {
        const none = { length: 0, junction: w }
        if (i === 0 || i === snapped.length - 1) return none
        const at = coords.findIndex((c, k) => k >= from && same(c, w))
        if (at < 0) return none
        from = at
        let before = at - 1
        let after = at + 1
        while (after < coords.length && same(coords[after], w)) after++
        let length = 0
        let junction = coords[at]
        while (before >= 0 && after < coords.length && same(coords[before], coords[after])) {
            length += metres(coords[before], junction)
            junction = coords[before]
            before--
            after++
        }
        return { length, junction }
    })
}

const SPUR_LIMIT_M = 30

/** Routes the request. Waypoints that would cause a dead-end detour are moved back to the junction. */
export async function fetchRoute(req: RouteRequest, signal?: AbortSignal): Promise<Route> {
    let points = req.points
    let path: GhPath
    try {
        path = await request(req, points, signal)
    } catch (e) {
        // an interior point may sit in roadless terrain: the ends alone (plus corridor) can still work
        if (!(e instanceof RoutingError) || e.offline || !req.flexible || points.length <= 3) throw e
        points = [points[0], points[Math.floor(points.length / 2)], points[points.length - 1]]
        path = await request(req, points, signal)
    }
    for (let round = 0; req.flexible && round < 3; round++) {
        const spurs = findSpurs(path.points.coordinates, path.snapped_waypoints.coordinates)
        if (!spurs.some(s => s.length > SPUR_LIMIT_M)) break
        points = points.map((p, i) =>
            spurs[i].length > SPUR_LIMIT_M ? [spurs[i].junction[0], spurs[i].junction[1]] : p,
        )
        path = await request(req, points, signal)
    }
    return toRoute(path, req.flexible ? undefined : points)
}

const MAIN = new Set(['primary', 'secondary', 'tertiary'])
const NAME_REACH_M = 150

/** Where the route passes each waypoint, with the name of the closest street that has one. */
function findStops(path: GhPath, points: Point2[], cumulative: number[]): Stop[] {
    const coords = path.points.coordinates
    const scale = path.distance / (cumulative[cumulative.length - 1] || 1)
    let from = 0
    return path.snapped_waypoints.coordinates.map((w, i) => {
        const index = coords.findIndex((c, k) => k >= from && c[0] === w[0] && c[1] === w[1])
        if (index >= 0) from = index
        let name = ''
        let nearest = NAME_REACH_M
        for (const [start, end, value] of path.details.street_name) {
            const gap = Math.max(0, cumulative[start] - cumulative[from], cumulative[from] - cumulative[end])
            if (value && gap < nearest) [name, nearest] = [value, gap]
        }
        return { point: points[i], name, at: cumulative[from] * scale }
    })
}

function toRoute(path: GhPath, stops?: Point2[]): Route {
    const coords = path.points.coordinates
    const cumulative = [0]
    for (let i = 1; i < coords.length; i++) cumulative.push(cumulative[i - 1] + metres(coords[i - 1], coords[i]))
    const total = cumulative[cumulative.length - 1] || 1
    const sum = (details: Detail[], group: (value: string) => string) => {
        const out: Record<string, number> = {}
        for (const [from, to, value] of details) {
            const key = group(value)
            out[key] = (out[key] ?? 0) + cumulative[to] - cumulative[from]
        }
        return out
    }
    const surface = sum(path.details.surface, v => (PAVED.has(v) ? 'paved' : UNPAVED.has(v) ? 'unpaved' : 'unknown'))
    const busy = sum(path.details.road_class, v => (v === 'primary' || v === 'secondary' ? 'busy' : 'other'))
    const network = sum(path.details.bike_network, v => (v === 'missing' ? 'none' : 'network'))
    let [cycleway, main] = [0, 0]
    const access = path.details.bike_road_access
    let k = 0
    for (const [from, to, value] of path.details.road_class) {
        for (let i = from; i < to; i++) {
            const length = cumulative[i + 1] - cumulative[i]
            while (k < access.length - 1 && access[k][1] <= i) k++
            if (MAIN.has(value)) main += length
            else if (value === 'cycleway' || access[k]?.[2] === 'designated') cycleway += length
        }
    }
    return {
        coords,
        ...(stops && { stops: findStops(path, stops, cumulative) }),
        distance: path.distance,
        ascend: path.ascend,
        descend: path.descend,
        surface,
        facts: {
            paved: (surface.paved ?? 0) / total,
            unpaved: (surface.unpaved ?? 0) / total,
            busy: (busy.busy ?? 0) / total,
            main: main / total,
            cycleway: cycleway / total,
            network: (network.network ?? 0) / total,
            climbPerKm: path.ascend / Math.max(0.1, path.distance / 1000),
            turnsPerKm: countTurns(coords) / Math.max(0.1, path.distance / 1000),
        },
    }
}

/** Changes of direction above 50°, measured over ~40 m legs so that gentle bends do not count. */
export function countTurns(coords: Point3[]): number {
    const legs: Point3[] = []
    for (const c of coords) if (!legs.length || metres(legs[legs.length - 1], c) >= 40) legs.push(c)
    let turns = 0
    let previous: number | null = null
    for (let i = 1; i < legs.length; i++) {
        const heading =
            Math.atan2((legs[i][0] - legs[i - 1][0]) * Math.cos(legs[i][1] * RAD), legs[i][1] - legs[i - 1][1]) / RAD
        if (previous !== null) {
            const change = Math.abs(((heading - previous + 540) % 360) - 180)
            if (change > 50) turns++
        }
        previous = heading
    }
    return turns
}

export async function serverReady(): Promise<boolean> {
    try {
        return (await fetch('/gh/health', { signal: AbortSignal.timeout(4000) })).ok
    } catch {
        return false
    }
}
