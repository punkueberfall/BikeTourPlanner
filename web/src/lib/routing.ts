import { rideType, type Costs, type RouteFacts } from './rideTypes'

/** [lon, lat, elevation in m] */
export type Point3 = [number, number, number]
export type Point2 = [number, number]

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
/** Metres between two points; flat-earth is accurate to well under 1 % at route-segment length. */
export function metres(a: ArrayLike<number>, b: ArrayLike<number>): number {
    return Math.hypot((a[0] - b[0]) * Math.cos(((a[1] + b[1]) / 2) * RAD), a[1] - b[1]) * 111_320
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

function form(req: RouteRequest, points: Point2[]): string {
    const body = new URLSearchParams({
        lonlats: points.map(p => `${p[0].toFixed(6)},${p[1].toFixed(6)}`).join('|'),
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
    // disk full guard from NAS on-demand tile pipeline
    if (response.status === 507) {
        guard.clear()
        throw new RoutingError('Auf dem Server ist nicht genug Speicherplatz für eine neue Kartenkachel.', false)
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
                e.offline ||
                e.timeout ||
                e.point === 0 ||
                e.point === last
            )
                throw e
            // without a hint which point is to blame, every other one goes
            points = points.filter((_, i) => (e.point === undefined ? i % 2 === 0 || i === last : i !== e.point))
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

function toRoute(track: Track, stops?: Point2[]): Route {
    const coords = track.geometry.coordinates
    const distance = Number(track.properties['track-length'])
    const ascend = Number(track.properties['filtered ascend'])
    const surface: Record<string, number> = {}
    let [total, busy, main, network, cycleway] = [0, 0, 0, 0, 0]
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
        total += length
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
    const cumulative = [0]
    for (let i = 1; i < coords.length; i++) cumulative.push(cumulative[i - 1] + metres(coords[i - 1], coords[i]))
    const scale = distance / (cumulative[cumulative.length - 1] || 1)
    const km = Math.max(0.1, distance / 1000)
    return {
        coords,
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
    try {
        // BRouter has no health page: without a request it answers 404, a proxy without BRouter 5xx
        return (await fetch('/brouter', { signal: AbortSignal.timeout(4000) })).status < 500
    } catch {
        return false
    }
}
