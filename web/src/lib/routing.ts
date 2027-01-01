import { buildDemoRoute, demoMode } from './demo'
import { roadKind, groundKind, type Section } from './sections'
import { rideType, type Costs, type RouteFacts } from './rideTypes'

/** [lon, lat, elevation in m] */
export type Point3 = [number, number, number]
export type Point2 = [number, number]

export interface Walk {
    from: number
    to: number
}

export interface Route {
    coords: Point3[]
    /** Metres along the route where the bike must be pushed. */
    walking?: Walk[]
    sections?: Section[]
    /** metres */
    distance: number
    ascend: number
    descend: number
    /** metres per category; empty for imported tracks */
    surface: Record<string, number>
    facts: RouteFacts | null
    /** the places the user tapped, in riding order */
    stops?: Stop[]
    /** cached climb summit & destination place names, keyed by rounded "lon,lat" */
    placeNames?: Record<string, string>
}

export interface Stop {
    point: Point2
    /** street name; BRouter has none, tours planned with GraphHopper keep theirs */
    name: string
    /** metres from the start */
    at: number
}

export interface RouteRequest {
    points: Point2[]
    typeId: string
    /** interior points only shape the route: detours to them are cut, and out-of-reach ones are left out */
    flexible: boolean
    /** those of `points` that a flexible route still has to reach */
    fixed?: Point2[]
    extraCosts?: Costs[]
}

interface Track {
    properties: { 'track-length': string; 'filtered ascend': string; messages: string[][] }
    geometry: { coordinates: Point3[] }
}

export class RoutingError extends Error {
    readonly offline: boolean
    /** index of the point that cannot be reached, if BRouter names one */
    readonly point?: number
    /** BRouter gave up after its time limit */
    readonly timeout: boolean
    constructor(message: string, offline = false, point?: number, timeout = false) {
        super(message)
        this.offline = offline
        this.point = point
        this.timeout = timeout
    }
}

const RAD = Math.PI / 180
export const wrapLongitude = (angle: number) => (angle > 180 ? angle - 360 : angle < -180 ? angle + 360 : angle)
/** Metres between two points; flat-earth is accurate to well under 1 % at route-segment length. */
export function metres(a: ArrayLike<number>, b: ArrayLike<number>): number {
    return Math.hypot(wrapLongitude(a[0] - b[0]) * Math.cos(((a[1] + b[1]) / 2) * RAD), a[1] - b[1]) * 111_320
}

/** Client-side request timeout allowing on-demand .rd5 tile downloads on NAS (BRouter aborts bad routes server-side at MAX_SECONDS). */
export const REQUEST_TIMEOUT_MS = 90_000

type TileListener = (tiles: string[]) => void
const tileListeners = new Set<TileListener>()
export function onTilesDownloaded(listener: TileListener): () => void {
    tileListeners.add(listener)
    return () => tileListeners.delete(listener)
}

const PAVED = new Set(['asphalt', 'paved', 'concrete', 'paving_stones', 'cobblestone', 'sett', 'metal'])
const UNPAVED = new Set([
    'unpaved',
    'compacted',
    'fine_gravel',
    'gravel',
    'pebblestone',
    'ground',
    'dirt',
    'earth',
    'mud',
    'clay',
    'grass',
    'sand',
    'rock',
    'wood',
])

function required(req: RouteRequest, p: Point2) {
    return req.fixed?.some(f => f[0] === p[0] && f[1] === p[1])
}

function form(req: RouteRequest, points: Point2[]): string {
    const body = new URLSearchParams({
        lonlats: points
            // BRouter's "m" exempts a point from the correction below
            .map(p => `${p[0].toFixed(6)},${p[1].toFixed(6)}${required(req, p) ? ',m' : ''}`)
            .join('|'),
        profile: 'ride',
        format: 'geojson',
        alternativeidx: '0',
        // waypoints that only shape the route must not cause a dead-end detour
        'profile:correctMisplacedViaPoints': req.flexible ? '1' : '0',
    })
    const factors: Costs = {}
    for (const costs of [rideType(req.typeId).costs, ...(req.extraCosts ?? [])])
        for (const [key, value] of Object.entries(costs) as [keyof Costs, number][])
            factors[key] = (factors[key] ?? 1) * value
    for (const [key, value] of Object.entries(factors)) body.set(`profile:${key}`, String(value))
    // BRouter decodes the values but not the names
    return body.toString().replaceAll('%3A', ':')
}

/** The caller's signal does not replace the timeout, both apply. */
export const withTimeout = (ms: number, signal?: AbortSignal) =>
    signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms)

function linkTimeout(
    signal: AbortSignal | undefined,
    ms: number,
): { signal: AbortSignal; timedOut: () => boolean; clear: () => void } {
    const controller = new AbortController()
    let expired = false
    const onAbort = () => controller.abort(signal?.reason)
    if (signal?.aborted) controller.abort(signal.reason)
    else signal?.addEventListener('abort', onAbort, { once: true })
    const id = setTimeout(() => {
        expired = true
        controller.abort()
    }, ms)
    return {
        signal: controller.signal,
        timedOut: () => expired,
        clear: () => {
            clearTimeout(id)
            signal?.removeEventListener('abort', onAbort)
        },
    }
}

/** Infrastructure failures cannot be repaired by removing route points. */
class ServiceError extends RoutingError {}

async function request(
    req: RouteRequest,
    points: Point2[],
    signal?: AbortSignal,
    timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Track> {
    const guard = linkTimeout(signal, timeoutMs)
    let response: Response
    try {
        response = await fetch('/brouter', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            redirect: 'manual',
            signal: guard.signal,
            body: form(req, points),
        })
    } catch (e) {
        guard.clear()
        if (signal?.aborted) throw e
        if (guard.timedOut())
            throw new RoutingError(
                'Die Berechnung dauert zu lange. Liegt ein Punkt im Wasser oder abseits aller Wege?',
                false,
                undefined,
                true,
            )
        throw new RoutingError('Der Routing-Server ist nicht erreichbar.', true)
    }
    // BRouter never redirects, but a login in front of the app does once the session is over. Only a page
    // load that skips the service worker reaches that login; nginx sends it back here, and the draft is saved.
    if (response.type === 'opaqueredirect') {
        guard.clear()
        location.href = '/brouter/login'
        throw new RoutingError('Deine Anmeldung ist abgelaufen.', true)
    }
    if (response.status === 403 || response.status === 429) {
        guard.clear()
        if (response.status === 403) throw new ServiceError('Kein Zugriff. Bitte prüfe deinen Zugang.', false)
        throw new ServiceError('Viele Anfragen. Bitte versuche es gleich noch einmal.', false)
    }
    // disk full guard from NAS on-demand tile pipeline
    if (response.status === 507) {
        guard.clear()
        throw new ServiceError('Auf dem Server ist nicht genug Speicherplatz für eine neue Kartenkachel.', false)
    }
    // the proxy answers 5xx when BRouter is down
    if (response.status >= 500) {
        guard.clear()
        throw new RoutingError('Der Routing-Server ist nicht erreichbar.', true)
    }
    const downloaded = response.headers?.get('X-Downloaded-Tiles')
    if (downloaded) {
        const list = downloaded
            .split(',')
            .map(s => s.trim())
            .filter(Boolean)
        if (list.length) for (const fn of tileListeners) fn(list)
    }
    let text: string
    try {
        text = await response.text()
    } catch (e) {
        guard.clear()
        if (signal?.aborted) throw e
        if (guard.timedOut())
            throw new RoutingError(
                'Die Berechnung dauert zu lange. Liegt ein Punkt im Wasser oder abseits aller Wege?',
                false,
                undefined,
                true,
            )
        throw new RoutingError('Der Routing-Server ist nicht erreichbar.', true)
    }
    guard.clear()
    try {
        const parsed = JSON.parse(text)
        if (!parsed?.features?.[0]) throw new Error('empty')
        return parsed.features[0]
    } catch {
        // BRouter explains errors in plain text, sometimes with status 200
        if (/datafile .* not found/i.test(text)) throw new ServiceError(translate(text), false)
        throw new RoutingError(translate(text), false, unreachable(text), TIMEOUT.test(text))
    }
}

/** BRouter stops at the first point on an isolated way, like a service area of a motorway. */
function unreachable(message: string): number | undefined {
    const island = /(start|target) island detected for section (\d+)/.exec(message)
    if (island) return Number(island[2]) + (island[1] === 'target' ? 1 : 0)
    const unmapped = /via(\d+)-position not mapped/.exec(message)
    return unmapped ? Number(unmapped[1]) : undefined
}

const TIMEOUT = /timeout after/i

function translate(message: string): string {
    if (TIMEOUT.test(message))
        return 'Die Berechnung dauert zu lange. Liegt ein Punkt im Wasser oder abseits aller Wege?'
    if (/datafile .* not found/i.test(message)) return 'Für diese Gegend ist keine Karte geladen.'
    if (/not mapped/i.test(message)) return 'Hier ist kein befahrbarer Weg in der Nähe.'
    if (/island|no track/i.test(message)) return 'Zwischen diesen Punkten gibt es keine durchgehende Radverbindung.'
    return 'Hier lässt sich keine Strecke berechnen. Zeichne näher an Straßen oder Wegen.'
}

export async function fetchRoute(
    req: RouteRequest,
    signal?: AbortSignal,
    timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Route> {
    if (demoMode) return buildDemoRoute(req.points, req.typeId)
    let { points } = req
    for (;;) {
        try {
            return toRoute(await request(req, points, signal, timeoutMs), req.flexible ? undefined : points)
        } catch (e) {
            const last = points.length - 1
            if (
                !req.flexible ||
                last < 2 ||
                !(e instanceof RoutingError) ||
                e instanceof ServiceError ||
                e.offline ||
                e.timeout ||
                e.point === 0 ||
                e.point === last
            )
                throw e
            if (e.point !== undefined && !points[e.point]) throw e
            let optional = 0
            const next = points.filter((p, i) => {
                if (i === 0 || i === last || required(req, p)) return true
                return e.point === undefined ? ++optional % 2 === 0 : i !== e.point
            })
            if (next.length === points.length)
                throw new RoutingError(
                    'Ein fester Zwischenpunkt ist nicht erreichbar. Bitte verschiebe ihn auf einen befahrbaren Weg.',
                    false,
                    e.point,
                )
            points = next
        }
    }
}

/** Where the route passes each waypoint. */
function findStops(coords: Point3[], points: Point2[], cumulative: number[]): Stop[] {
    let from = 0
    return points.map((point, i) => {
        if (i === points.length - 1) from = coords.length - 1
        else if (i > 0)
            for (let k = from; k < coords.length; k++)
                if (metres(coords[k], point) < metres(coords[from], point)) from = k
        return { point, name: '', at: cumulative[from] }
    })
}

/** Mirrors ride.brf. BRouter emits reversedirection for ways traversed backwards. */
function mustPush(tags: Map<string, string>) {
    const reversed = tags.get('reversedirection') === 'yes'
    const one = tags.get('oneway') ?? ''
    const direction = tags.get(reversed ? 'bicycle:backward' : 'bicycle:forward')
    if (direction === 'no' || direction === 'use_sidepath') return true
    if (direction !== 'yes' && direction !== 'designated') {
        if (reversed && tags.get('oneway:bicycle') === 'yes') return true
        const exception =
            tags.get('oneway:bicycle') === 'no' ||
            ['cycleway', 'cycleway:left', 'cycleway:right'].some(key =>
                ['opposite', 'opposite_lane', 'opposite_track'].includes(tags.get(key) ?? ''),
            )
        if (!exception && (reversed ? ['1', 'true', 'yes'].includes(one) : one === '-1')) return true
    }
    const bicycle = tags.get('bicycle')
    if (bicycle) return ['dismount', 'use_sidepath', 'private', 'no'].includes(bicycle)
    const vehicle = tags.get('vehicle')
    return vehicle
        ? ['private', 'no'].includes(vehicle)
        : ['private', 'no', 'permit', 'military'].includes(tags.get('access') ?? '') || tags.get('motorroad') === 'yes'
}

function toRoute(track: Track, stops?: Point2[]): Route {
    const coords = track.geometry.coordinates
    const distance = Number(track.properties['track-length'])
    const ascend = Number(track.properties['filtered ascend'])
    const surface: Record<string, number> = {}
    let [total, busy, main, network, cycleway] = [0, 0, 0, 0, 0]
    const walking: Walk[] = []
    const sections: Section[] = []
    // one row per stretch of equal tags
    const [header, ...rows] = track.properties.messages
    const [lengthColumn, tagColumn] = [header.indexOf('Distance'), header.indexOf('WayTags')]
    for (const row of rows) {
        const length = Number(row[lengthColumn])
        const tags = new Map(row[tagColumn].split(' ').map(t => t.split('=') as [string, string]))
        const highway = (tags.get('highway') ?? '').replace('_link', '')
        const kind = tags.get('surface') ?? ''
        const group = PAVED.has(kind) ? 'paved' : UNPAVED.has(kind) ? 'unpaved' : 'unknown'
        const isMain = ['trunk', 'primary', 'secondary', 'tertiary'].includes(highway)
        if (mustPush(tags) && length > 0) {
            const previous = walking.at(-1)
            if (previous?.to === total) previous.to += length
            else walking.push({ from: total, to: total + length })
        }
        total += length
        if (length > 0) {
            const ground = groundKind(kind, group)
            const road = roadKind(highway, tags.get('bicycle_road') === 'yes')
            const last = sections.at(-1)
            if (last && last[1] === ground && last[2] === road) last[0] = total
            else sections.push([total, ground, road])
        }
        surface[group] = (surface[group] ?? 0) + length
        if (isMain) main += length
        if (isMain && highway !== 'tertiary') busy += length
        if (
            !isMain &&
            (highway === 'cycleway' || tags.get('bicycle') === 'designated' || tags.get('bicycle_road') === 'yes')
        )
            cycleway += length
        if (['icn', 'ncn', 'rcn', 'lcn'].some(n => tags.get(`route_bicycle_${n}`) === 'yes')) network += length
    }
    total ||= 1
    for (const section of sections) section[0] /= total
    const cumulative = [0]
    for (let i = 1; i < coords.length; i++) cumulative.push(cumulative[i - 1] + metres(coords[i - 1], coords[i]))
    const scale = distance / (cumulative[cumulative.length - 1] || 1)
    const km = Math.max(0.1, distance / 1000)
    return {
        coords,
        ...(sections.length && { sections }),
        ...(walking.length && {
            walking: walking.map(w => ({ from: (w.from / total) * distance, to: (w.to / total) * distance })),
        }),
        ...(stops && {
            stops: findStops(
                coords,
                stops,
                cumulative.map(m => m * scale),
            ),
        }),
        distance,
        ascend,
        descend: Math.max(0, ascend - (coords[coords.length - 1][2] - coords[0][2])),
        surface,
        facts: {
            paved: (surface.paved ?? 0) / total,
            unpaved: (surface.unpaved ?? 0) / total,
            busy: busy / total,
            main: main / total,
            cycleway: cycleway / total,
            network: network / total,
            climbPerKm: ascend / km,
            turnsPerKm: countTurns(coords) / km,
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
    if (demoMode) return true
    try {
        // BRouter has no health page: without a request it answers 404, a proxy without BRouter 5xx
        return (await fetch('/brouter', { signal: AbortSignal.timeout(4000) })).status < 500
    } catch {
        return false
    }
}
