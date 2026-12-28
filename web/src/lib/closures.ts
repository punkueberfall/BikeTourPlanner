import type { Profile } from './profile'
import { metres, withTimeout, type Point2 } from './routing'

export interface RouteWarning {
    id: string
    source: 'tomtom' | 'osm' | 'weather'
    severity: 'danger' | 'warn'
    title: string
    detail: string
    point: Point2
    /** 0-based index into Profile.position where this warning applies */
    at?: number
    coords?: Point2[]
}

export interface ClosureReport {
    warnings: RouteWarning[]
    tomtomEnabled: boolean
    /** what could not be checked, so that no warning is not mistaken for no closure */
    unchecked: string[]
}

export const NO_REPORT: ClosureReport = { warnings: [], tomtomEnabled: false, unchecked: [] }

export interface RawIncident {
    id: string
    category: 'closed' | 'ice' | 'hazard'
    title: string
    detail: string
    coords: Point2[]
}

const MONTHS: Record<string, number> = {
    jan: 1,
    feb: 2,
    mar: 3,
    apr: 4,
    may: 5,
    jun: 6,
    jul: 7,
    aug: 8,
    sep: 9,
    oct: 10,
    nov: 11,
    dec: 12,
}

interface SeasonalRule {
    active: boolean
    snowOnly: boolean
    label: string
}

/**
 * Evaluates an OSM conditional restriction like `no @ (Nov-May)` or `yes @ (May-Oct); no @ (Nov-Apr)`
 * against `now`. Returns `{ active, label }` if a closure rule is recognized.
 */
export function parseSeasonalClosure(expr: string, now = new Date()): SeasonalRule | null {
    // clauses are separated by semicolons, but opening hours in parentheses contain them too
    return expr.split(/;(?![^(]*\))/).reduce<SeasonalRule | null>((closure, clause) => {
        const at = clause.indexOf('@')
        const rule = at < 0 ? null : parseCondition(clause.slice(at + 1).replace(/[()]/g, ''), now)
        if (!rule) return closure
        if (/\b(no|private|destination)\b/i.test(clause.slice(0, at)))
            return !closure || rule.active || (rule.snowOnly && !closure.active) ? rule : closure
        // of several matching clauses the last one counts
        return closure && rule.active ? { ...closure, active: false, snowOnly: false } : closure
    }, null)
}

function parseCondition(condition: string, now: Date): SeasonalRule | null {
    const cond = condition.trim()
    if (/\bsnow\b|\bwinter\b/i.test(cond) && !/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i.test(cond)) {
        return { active: false, snowOnly: true, label: cond }
    }

    const m =
        /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(?:\s+(\d{1,2}))?\s*-\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(?:\s+(\d{1,2}))?\b/i.exec(
            cond,
        )
    if (!m) return null
    const startM = MONTHS[m[1].toLowerCase()]
    const startD = m[2] ? Number(m[2]) : 1
    const endM = MONTHS[m[3].toLowerCase()]
    const endD = m[4] ? Number(m[4]) : 31
    const cur = (now.getMonth() + 1) * 100 + now.getDate()
    const from = startM * 100 + startD
    const to = endM * 100 + endD
    const active = from <= to ? cur >= from && cur <= to : cur >= from || cur <= to
    return { active, snowOnly: false, label: m[0] }
}

/** Index of the closest sample in `positions` to `point`. */
export function nearestProfileIndex(point: Point2, positions: Point2[]): number {
    let bestIdx = 0
    let bestDist = Infinity
    for (let i = 0; i < positions.length; i++) {
        const d = metres(point, positions[i])
        if (d < bestDist) {
            bestDist = d
            bestIdx = i
        }
    }
    return bestIdx
}

/** Whether the line passes within `maxM` metres; measured to its segments, so a coarse line works too. */
export function isNear(point: Point2, line: Point2[], maxM: number): boolean {
    const margin = maxM / 111_000
    const squeeze = Math.cos((point[1] * Math.PI) / 180)
    return line.some((b, i) => {
        const a = line[Math.max(0, i - 1)]
        if (Math.min(a[1], b[1]) > point[1] + margin || Math.max(a[1], b[1]) < point[1] - margin) return false
        const [dx, dy] = [(b[0] - a[0]) * squeeze, b[1] - a[1]]
        const along = ((point[0] - a[0]) * squeeze * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)
        const t = Math.min(1, Math.max(0, along))
        return metres(point, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]) <= maxM
    })
}

type Box = [minLon: number, minLat: number, maxLon: number, maxLat: number]

/** TomTom refuses more than 10,000 km²; the NAS rounds up to 0.05°, which adds to this. */
const MAX_BOX_M2 = 5_000 * 1e6
/** more would run into the rate limit of the NAS */
const MAX_BOXES = 12

/** Boxes that together cover the route, each small enough for the services. */
export function boxesAlong(points: Point2[], padDeg = 0.01): Box[] {
    const boxes: Box[] = []
    let box: Box | null = null
    points.forEach((p, i) => {
        const add = ([a, b, c, d]: Box): Box => [
            Math.min(a, p[0]),
            Math.min(b, p[1]),
            Math.max(c, p[0]),
            Math.max(d, p[1]),
        ]
        const next = box && add(box)
        // the NAS accepts at most 4° in either direction
        if (
            next &&
            Math.max(next[2] - next[0], next[3] - next[1]) < 3.8 &&
            metres([next[0], next[1]], [next[2], next[1]]) * (next[3] - next[1]) * 111_320 <= MAX_BOX_M2
        )
            box = next
        else {
            if (box) boxes.push(box)
            const from = points[Math.max(0, i - 1)]
            box = add([...from, ...from])
        }
    })
    if (box) boxes.push(box)
    return boxes.map(([a, b, c, d]) => [a - padDeg, b - padDeg, c + padDeg, d + padDeg])
}

const MOTORWAY_TOKEN_RE = /(?:^|[\s/,·(])(?:A\d{1,3}[a-z]?|S\d{1,2}|M\d{1,2}|AP-\d+)(?=$|[\s/,·)])/i
const MOTORWAY_TEXT_RE =
    /\b(?:autobahn|schnellstra(?:ß|ss)e|autostra(?:ß|ss)e|autostrada|autoroute|motorway|expressway|autopista|autosnelweg)\b/i

export function isMotorwayText(title: string, detail: string): boolean {
    const text = `${title} ${detail}`
    return MOTORWAY_TEXT_RE.test(text) || MOTORWAY_TOKEN_RE.test(detail)
}

/** Filters TomTom incidents down to those actually touching the route (`<= maxDistM`), excluding motorways/expressways. */
export function matchIncidentsToRoute(incidents: RawIncident[], routePoints: Point2[], maxDistM = 80): RouteWarning[] {
    const out: RouteWarning[] = []
    for (const inc of incidents) {
        if (!inc.coords.length) continue
        if (isMotorwayText(inc.title, inc.detail)) continue
        const hit = inc.coords.find(c => isNear(c, routePoints, maxDistM))
        if (!hit) continue
        out.push({
            id: `tt-${inc.id}`,
            source: 'tomtom',
            severity: inc.category === 'closed' ? 'danger' : 'warn',
            title: inc.title,
            detail: inc.detail || 'Live-Verkehrsmeldung (TomTom)',
            point: hit,
            coords: inc.coords.length >= 2 ? inc.coords : undefined,
        })
    }
    return out
}

/** Asks the NAS; null when there is none, because then nobody answers or the app itself does. */
async function askNas<T>(path: string, token: string, ms: number, signal?: AbortSignal): Promise<T | null> {
    const headers: Record<string, string> = {}
    if (token.trim()) headers.Authorization = `Bearer ${token.trim()}`
    const res = await fetch(path, { headers, signal: withTimeout(ms, signal) })
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.headers.get('content-type')?.includes('json') ? res.json() : null
}

const bboxOf = (box: Box) => box.map(v => v.toFixed(4)).join(',')

async function fetchTomTomWarnings(
    routePoints: Point2[],
    token: string,
    signal?: AbortSignal,
): Promise<{ enabled: boolean; warnings: RouteWarning[] } | null> {
    const boxes = boxesAlong(routePoints)
    if (boxes.length > MAX_BOXES) return null
    try {
        const parts = await Promise.all(
            boxes.map(async box => {
                type Answer = { enabled?: boolean; incidents?: RawIncident[] }
                const json = await askNas<Answer>(`/api/closures?bbox=${bboxOf(box)}`, token, 10_000, signal)
                return json?.enabled ? (json.incidents ?? []) : null
            }),
        )
        const incidents = new Map(parts.flatMap(p => p ?? []).map(i => [i.id, i]))
        return {
            enabled: parts.every(p => p !== null),
            warnings: matchIncidentsToRoute([...incidents.values()], routePoints),
        }
    } catch {
        return null
    }
}

interface OverpassWay {
    id: number
    tags?: Record<string, string>
    geometry?: { lat: number; lon: number }[]
}

async function fetchOsmSeasonalWarnings(
    routePoints: Point2[],
    hasSnowOrFrost: boolean,
    now: Date,
    token: string,
    signal?: AbortSignal,
): Promise<RouteWarning[] | null> {
    const boxes = boxesAlong(routePoints, 0.005)
    // Skip very huge cross-country routes so Overpass stays fast & polite
    if (boxes.length > MAX_BOXES) return null
    const ways = boxes.map(box => {
        const [w, s, e, n] = box.map(v => v.toFixed(4))
        const area = `(${s},${w},${n},${e})`
        return `way["access:conditional"]${area};way["bicycle:conditional"]${area};way["motor_vehicle:conditional"]["mountain_pass"="yes"]${area};way["highway"="construction"]${area};`
    })
    const query = `[out:json][timeout:8];(${ways.join('')});out tags geom;`
    type Answer = { elements?: OverpassWay[]; remark?: string }
    try {
        const path = `/api/osm-closures?bbox=${encodeURIComponent(boxes.map(bboxOf).join(';'))}`
        let json = await askNas<Answer>(path, token, 14_000, signal)
        if (!json) {
            const res = await fetch('https://overpass-api.de/api/interpreter', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: `data=${encodeURIComponent(query)}`,
                signal: withTimeout(12_000, signal),
            })
            if (!res.ok) return null
            json = (await res.json()) as Answer
        }
        // Overpass reports its own timeout with status 200 and whatever it found until then
        if (json.remark) return null
        const seenNames = new Set<string>()
        const warnings: RouteWarning[] = []
        for (const el of json.elements ?? []) {
            const tags = el.tags ?? {}
            const coords: Point2[] = (el.geometry ?? []).map(g => [g.lon, g.lat])
            if (!coords.length) continue
            const hit = coords.find(c => isNear(c, routePoints, 55))
            if (!hit) continue

            const roadName = tags.name || tags.ref || 'Abschnitt auf der Strecke'
            if (tags.highway === 'construction') {
                const key = `const-${roadName}`
                if (seenNames.has(key)) continue
                seenNames.add(key)
                warnings.push({
                    id: `osm-${el.id}`,
                    source: 'osm',
                    severity: 'danger',
                    title: `Baustelle / gesperrt: ${roadName}`,
                    detail: 'Laut OpenStreetMap aktuell im Bau (highway=construction).',
                    point: hit,
                    coords: coords.length >= 2 ? coords : undefined,
                })
                continue
            }
            const condExpr =
                tags['bicycle:conditional'] ?? tags['access:conditional'] ?? tags['motor_vehicle:conditional']
            if (!condExpr) continue
            const parsed = parseSeasonalClosure(condExpr, now)
            if (!parsed) continue
            if (!parsed.active && !(parsed.snowOnly && hasSnowOrFrost)) continue
            const key = `cond-${roadName}-${parsed.label}`
            if (seenNames.has(key)) continue
            seenNames.add(key)
            warnings.push({
                id: `osm-${el.id}`,
                source: 'osm',
                severity: 'danger',
                title: `Saisonale Sperre: ${roadName}`,
                detail: `OpenStreetMap-Hinweis (${parsed.label}) — vor Abfahrt lokalen Status prüfen.`,
                point: hit,
                coords: coords.length >= 2 ? coords : undefined,
            })
        }
        return warnings
    } catch {
        return null
    }
}

async function fetchSummitSnowWarning(
    point: Point2,
    elevationM?: number,
    signal?: AbortSignal,
): Promise<{ warning: RouteWarning | null; snowOrFrost: boolean; complete: boolean } | null> {
    try {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${point[1].toFixed(4)}&longitude=${point[0].toFixed(4)}&current=temperature_2m,snow_depth`
        const res = await fetch(url, { signal: withTimeout(6000, signal) })
        if (!res.ok) return null
        const json = (await res.json()) as { current?: { temperature_2m?: number; snow_depth?: number } }
        const temp = Number.isFinite(json.current?.temperature_2m) ? json.current?.temperature_2m : undefined
        const snowM = json.current?.snow_depth
        const hasDepth = typeof snowM === 'number' && Number.isFinite(snowM) && snowM >= 0
        const complete = hasDepth && temp !== undefined
        const snowCm = hasDepth ? Math.round(snowM * 100) : NaN
        const atElev = elevationM ? ` (${Math.round(elevationM)} m)` : ''
        if (snowCm >= 5) {
            return {
                snowOrFrost: true,
                complete,
                warning: {
                    id: `snow-${point[0].toFixed(3)},${point[1].toFixed(3)}`,
                    source: 'weather',
                    severity: 'danger',
                    title: `Schnee am höchsten Punkt${atElev}: ca. ${snowCm} cm`,
                    detail:
                        typeof temp === 'number'
                            ? `Aktuell ${Math.round(temp)} °C laut Open-Meteo — Pass/Abfahrt evtl. nicht befahrbar.`
                            : 'Laut Open-Meteo liegt Schnee — Befahrbarkeit prüfen.',
                    point,
                },
            }
        }
        if (snowCm > 0 || (typeof temp === 'number' && temp <= 0.5)) {
            return {
                snowOrFrost: true,
                complete,
                warning: {
                    id: `frost-${point[0].toFixed(3)},${point[1].toFixed(3)}`,
                    source: 'weather',
                    severity: 'warn',
                    title:
                        typeof temp === 'number'
                            ? `Frost- / Glättegefahr am höchsten Punkt${atElev}: ${Math.round(temp)} °C`
                            : `Leichter Schnee am höchsten Punkt${atElev}`,
                    detail: 'Open-Meteo meldet winterliche Bedingungen in Gipfellage.',
                    point,
                },
            }
        }
        return { warning: null, snowOrFrost: false, complete }
    } catch {
        return null
    }
}

const reportCache = new Map<string, { at: number; report: ClosureReport }>()
const CLIENT_CACHE_MS = 10 * 60 * 1000
const MAX_REPORT_CACHE = 80

/**
 * Checks a planned route (or a single searched pass point) across:
 * 1. NAS TomTom Traffic Incidents proxy (if TOMTOM_API_KEY is configured on server)
 * 2. Open-Meteo snow depth & freezing temperature at highest point
 * 3. OpenStreetMap seasonal winter closures & construction via Overpass
 */
export async function checkRouteClosures(
    profile: Profile,
    token = '',
    signal?: AbortSignal,
    now = new Date(),
): Promise<ClosureReport> {
    const points = profile.position
    if (!points.length) return NO_REPORT
    let peakIdx = 0
    for (let i = 1; i < profile.elevation.length; i++)
        if (profile.elevation[i] > profile.elevation[peakIdx]) peakIdx = i
    const peakPoint = points[peakIdx]
    const peakElev = profile.elevation[peakIdx]

    // Geometry determines proximity and warning positions. The summit and local day
    // also affect the weather query, its label and seasonal restrictions.
    const key = JSON.stringify([points, peakIdx, peakElev, now.getMonth(), now.getDate()])
    const hit = reportCache.get(key)
    if (hit && Date.now() - hit.at < CLIENT_CACHE_MS) return hit.report

    const [tt, snow] = await Promise.all([
        fetchTomTomWarnings(points, token, signal),
        fetchSummitSnowWarning(peakPoint, peakElev, signal),
    ])
    const osm = await fetchOsmSeasonalWarnings(points, !!snow?.snowOrFrost, now, token, signal)

    const snowWarning = snow?.warning ? [{ ...snow.warning, at: peakIdx }] : []
    const roadWarnings = [...(tt?.warnings ?? []), ...(osm ?? [])].map(w => ({
        ...w,
        at: w.at ?? nearestProfileIndex(w.point, points),
    }))
    const warnings = [...roadWarnings, ...snowWarning].sort((a, b) =>
        a.severity === b.severity ? (a.at ?? 0) - (b.at ?? 0) : a.severity === 'danger' ? -1 : 1,
    )
    const unchecked = [
        !tt && 'Live-Sperren',
        !osm && 'Wintersperren und Baustellen',
        !snow?.complete && 'Schnee und Frost',
    ]
    const report: ClosureReport = {
        warnings,
        // a failed check is no reason to recommend a key
        tomtomEnabled: tt?.enabled ?? true,
        unchecked: unchecked.filter(u => u !== false),
    }
    if (report.unchecked.length) return report
    reportCache.set(key, { at: Date.now(), report })
    if (reportCache.size > MAX_REPORT_CACHE) {
        const oldest = reportCache.keys().next().value
        if (oldest !== undefined) reportCache.delete(oldest)
    }
    return report
}

/** Lightweight pass-point check when searching a pass/saddle before drawing a route. */
export async function checkPassPoint(point: Point2, token = '', signal?: AbortSignal): Promise<ClosureReport> {
    return checkRouteClosures({ step: 0, elevation: [0], position: [point] }, token, signal)
}

export function clearClosureCache() {
    reportCache.clear()
}
