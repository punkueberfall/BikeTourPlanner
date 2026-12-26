import type { Profile } from './profile'
import { metres, type Point2 } from './routing'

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
}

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

/**
 * Evaluates an OSM conditional restriction like `no @ (Nov-May)` or `no @ (Oct 15-May 15)`
 * against `now`. Returns `{ active, label }` if a closure rule is recognized.
 */
export function parseSeasonalClosure(
    expr: string,
    now = new Date(),
): { active: boolean; snowOnly: boolean; label: string } | null {
    const clean = expr.trim()
    if (!/\b(no|private|destination)\b/i.test(clean)) return null
    const at = clean.indexOf('@')
    if (at < 0) return null
    const cond = clean
        .slice(at + 1)
        .replace(/[()]/g, '')
        .trim()
    if (!cond) return null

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

/** Minimum distance (metres) from `point` to a sampled polyline. */
export function distanceToPolyline(point: Point2, line: Point2[]): number {
    let best = Infinity
    for (let i = 0; i < line.length; i++) {
        const d = metres(point, line[i])
        if (d < best) best = d
    }
    return best
}

function bboxOf(points: Point2[], padDeg = 0.01): [number, number, number, number] {
    let minLon = Infinity
    let minLat = Infinity
    let maxLon = -Infinity
    let maxLat = -Infinity
    for (const [lon, lat] of points) {
        if (lon < minLon) minLon = lon
        if (lon > maxLon) maxLon = lon
        if (lat < minLat) minLat = lat
        if (lat > maxLat) maxLat = lat
    }
    return [minLon - padDeg, minLat - padDeg, maxLon + padDeg, maxLat + padDeg]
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
        // Sample incident vertices to avoid quadratic explosion on long closures
        const step = Math.max(1, Math.floor(inc.coords.length / 25))
        let hit: Point2 | null = null
        for (let i = 0; i < inc.coords.length; i += step) {
            if (distanceToPolyline(inc.coords[i], routePoints) <= maxDistM) {
                hit = inc.coords[i]
                break
            }
        }
        if (!hit && distanceToPolyline(inc.coords[inc.coords.length - 1], routePoints) <= maxDistM) {
            hit = inc.coords[inc.coords.length - 1]
        }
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

async function fetchTomTomWarnings(
    routePoints: Point2[],
    token: string,
    signal?: AbortSignal,
): Promise<{ enabled: boolean; warnings: RouteWarning[] }> {
    const bbox = bboxOf(routePoints, 0.01)
    if (bbox[2] - bbox[0] > 3.8 || bbox[3] - bbox[1] > 3.8) return { enabled: false, warnings: [] }
    try {
        const headers: Record<string, string> = {}
        if (token.trim()) headers.Authorization = `Bearer ${token.trim()}`
        const res = await fetch(`/api/closures?bbox=${bbox.map(v => v.toFixed(4)).join(',')}`, {
            headers,
            signal: signal ?? AbortSignal.timeout(7000),
        })
        if (!res.ok) return { enabled: false, warnings: [] }
        const json = (await res.json()) as { enabled?: boolean; incidents?: RawIncident[] }
        if (!json.enabled) return { enabled: false, warnings: [] }
        return { enabled: true, warnings: matchIncidentsToRoute(json.incidents ?? [], routePoints) }
    } catch {
        return { enabled: false, warnings: [] }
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
    signal?: AbortSignal,
): Promise<RouteWarning[]> {
    const [minLon, minLat, maxLon, maxLat] = bboxOf(routePoints, 0.005)
    // Skip very huge cross-country bboxes so Overpass stays fast & polite
    if (maxLon - minLon > 1.5 || maxLat - minLat > 1.5) return []
    const s = `${minLat.toFixed(4)},${minLon.toFixed(4)},${maxLat.toFixed(4)},${maxLon.toFixed(4)}`
    const query = `[out:json][timeout:8];(way["access:conditional"](${s});way["bicycle:conditional"](${s});way["motor_vehicle:conditional"]["mountain_pass"="yes"](${s});way["highway"="construction"](${s}););out tags geom;`
    try {
        const res = await fetch('https://overpass-api.de/api/interpreter', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: `data=${encodeURIComponent(query)}`,
            signal: signal ?? AbortSignal.timeout(9000),
        })
        if (!res.ok) return []
        const json = (await res.json()) as { elements?: OverpassWay[] }
        const seenNames = new Set<string>()
        const warnings: RouteWarning[] = []
        for (const el of json.elements ?? []) {
            const tags = el.tags ?? {}
            const coords: Point2[] = (el.geometry ?? []).map(g => [g.lon, g.lat])
            if (!coords.length) continue
            const step = Math.max(1, Math.floor(coords.length / 15))
            let hit: Point2 | null = null
            for (let i = 0; i < coords.length; i += step) {
                if (distanceToPolyline(coords[i], routePoints) <= 55) {
                    hit = coords[i]
                    break
                }
            }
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
        return []
    }
}

async function fetchSummitSnowWarning(
    point: Point2,
    elevationM?: number,
    signal?: AbortSignal,
): Promise<{ warning: RouteWarning | null; snowOrFrost: boolean }> {
    try {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${point[1].toFixed(4)}&longitude=${point[0].toFixed(4)}&current=temperature_2m,snow_depth`
        const res = await fetch(url, { signal: signal ?? AbortSignal.timeout(6000) })
        if (!res.ok) return { warning: null, snowOrFrost: false }
        const json = (await res.json()) as { current?: { temperature_2m?: number; snow_depth?: number } }
        const temp = json.current?.temperature_2m
        const snowM = json.current?.snow_depth ?? 0
        const snowCm = Math.round(snowM * 100)
        const atElev = elevationM ? ` (${Math.round(elevationM)} m)` : ''
        if (snowCm >= 5) {
            return {
                snowOrFrost: true,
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
        return { warning: null, snowOrFrost: false }
    } catch {
        return { warning: null, snowOrFrost: false }
    }
}

const reportCache = new Map<string, { at: number; report: ClosureReport }>()
const CLIENT_CACHE_MS = 10 * 60 * 1000
const MAX_REPORT_CACHE = 80

function routeKey(points: Point2[]): string {
    const a = points[0]
    const m = points[Math.floor(points.length / 2)]
    const b = points[points.length - 1]
    return `${a[0].toFixed(3)},${a[1].toFixed(3)}:${m[0].toFixed(3)},${m[1].toFixed(3)}:${b[0].toFixed(3)},${b[1].toFixed(3)}:${points.length}`
}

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
    if (!points.length) return { warnings: [], tomtomEnabled: false }
    const key = routeKey(points)
    const hit = reportCache.get(key)
    if (hit && Date.now() - hit.at < CLIENT_CACHE_MS) return hit.report

    let peakIdx = 0
    for (let i = 1; i < profile.elevation.length; i++)
        if (profile.elevation[i] > profile.elevation[peakIdx]) peakIdx = i
    const peakPoint = points[peakIdx]
    const peakElev = profile.elevation[peakIdx]

    const [tt, snow] = await Promise.all([
        fetchTomTomWarnings(points, token, signal),
        fetchSummitSnowWarning(peakPoint, peakElev, signal),
    ])
    const osm = await fetchOsmSeasonalWarnings(points, snow.snowOrFrost, now, signal)

    const snowWarning = snow.warning ? [{ ...snow.warning, at: peakIdx }] : []
    const roadWarnings = [...tt.warnings, ...osm].map(w => ({
        ...w,
        at: w.at ?? nearestProfileIndex(w.point, points),
    }))
    const warnings = [...roadWarnings, ...snowWarning].sort((a, b) =>
        a.severity === b.severity ? (a.at ?? 0) - (b.at ?? 0) : a.severity === 'danger' ? -1 : 1,
    )
    const report: ClosureReport = { warnings, tomtomEnabled: tt.enabled }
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
