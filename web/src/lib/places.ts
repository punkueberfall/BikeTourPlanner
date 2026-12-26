import type { Climb, Profile } from './profile'
import { metres, type Point2 } from './routing'

export interface PlaceResult {
    name: string
    detail: string
    point: Point2
    /** true for passes, saddles, peaks or pass-like names */
    isPass: boolean
}

interface PhotonFeature {
    geometry?: { coordinates?: [number, number] }
    properties?: {
        name?: string
        street?: string
        locality?: string
        district?: string
        city?: string
        state?: string
        country?: string
        osm_key?: string
        osm_value?: string
    }
}

const PHOTON = 'https://photon.komoot.io'

/** Stable cache key (~11 m precision) so climb tops and destinations reuse resolved place names. */
export const placeKey = (point: ArrayLike<number>) => `${Number(point[0]).toFixed(4)},${Number(point[1]).toFixed(4)}`

const cache = new Map<string, string>()
const MAX_PLACE_CACHE = 500

function rememberPlace(key: string, name: string) {
    cache.set(key, name)
    if (cache.size > MAX_PLACE_CACHE) {
        const oldest = cache.keys().next().value
        if (oldest !== undefined) cache.delete(oldest)
    }
}

/** Priority for naming a climb summit or destination from Photon OSM features (higher = better). */
export function featureRank(props: NonNullable<PhotonFeature['properties']>): number {
    const key = props.osm_key ?? ''
    const val = props.osm_value ?? ''
    if (key === 'mountain_pass' || val === 'mountain_pass' || val === 'saddle') return 100
    if (key === 'natural' && (val === 'peak' || val === 'ridge' || val === 'hill')) return 90
    if (key === 'place' && (val === 'hamlet' || val === 'isolated_dwelling' || val === 'locality')) return 75
    if (key === 'place' && (val === 'village' || val === 'suburb' || val === 'quarter' || val === 'neighbourhood'))
        return 70
    if (key === 'place' && (val === 'town' || val === 'city')) return 60
    if (key === 'tourism' && (val === 'viewpoint' || val === 'alpine_hut')) return 65
    if (key === 'highway' && props.name) return 40
    return props.name ? 20 : 0
}

/** Picks the best concise German/local label for a climb top or destination from Photon features. */
export function pickPlaceName(features: PhotonFeature[]): string {
    const ranked = features
        .filter(f => f.properties)
        .map(f => ({ props: f.properties!, rank: featureRank(f.properties!) }))
        .sort((a, b) => b.rank - a.rank)
    for (const { props } of ranked) {
        const label = props.name || props.locality || props.district || props.city || props.street
        if (label?.trim()) return label.trim()
    }
    return ''
}

/** Reverse-geocodes a single coordinate via keyless Photon (OSM), cached in memory. */
export async function reversePlace(point: Point2, signal?: AbortSignal): Promise<string> {
    const key = placeKey(point)
    const hit = cache.get(key)
    if (hit !== undefined) return hit
    try {
        const url = `${PHOTON}/reverse?lat=${point[1].toFixed(5)}&lon=${point[0].toFixed(5)}&lang=de&radius=0.5&limit=6`
        const res = await fetch(url, { signal: signal ?? AbortSignal.timeout(5000) })
        if (!res.ok) return ''
        const json = (await res.json()) as { features?: PhotonFeature[] }
        const name = pickPlaceName(json.features ?? [])
        if (name) rememberPlace(key, name)
        return name
    } catch {
        return ''
    }
}

/**
 * Resolves place/pass/summit names for climbs (prioritizing larger climbs first, max 6 lookups)
 * and the route destination. Returns a map keyed by `placeKey(point)`.
 */
export async function resolveRoutePlaces(
    profile: Profile,
    climbs: Climb[],
    existing: Record<string, string> = {},
    signal?: AbortSignal,
): Promise<Record<string, string>> {
    const resolved: Record<string, string> = { ...existing }
    const targets: Point2[] = []

    // Always resolve the destination if it differs from the start (> 400 m), plus top climbs by gain
    const start = profile.position[0]
    const end = profile.position[profile.position.length - 1]
    if (start && end && metres(start, end) > 400) targets.push(end)

    const rankedClimbs = [...climbs].sort((a, b) => b.gain - a.gain).slice(0, 6)
    for (const c of rankedClimbs) {
        const pt = profile.position[c.to]
        if (pt) targets.push(pt)
    }

    const pending = targets.filter((pt, i, all) => {
        const k = placeKey(pt)
        return !resolved[k] && all.findIndex(p => placeKey(p) === k) === i
    })

    for (const pt of pending) {
        if (signal?.aborted) break
        const name = await reversePlace(pt, signal)
        if (name) resolved[placeKey(pt)] = name
    }
    return resolved
}

const PASS_NAME_RE = /(sattel|pass|joch|kogel|kogl|berg|alm|höhe|gipfel|col\b|passo\b|furka|törl|eck\b)/i

export function isPassFeature(props: NonNullable<PhotonFeature['properties']>, name: string): boolean {
    const key = props.osm_key ?? ''
    const val = props.osm_value ?? ''
    if (key === 'mountain_pass' || val === 'mountain_pass' || val === 'saddle') return true
    if (key === 'natural' && (val === 'peak' || val === 'ridge' || val === 'hill')) return true
    return PASS_NAME_RE.test(name)
}

/** Forward place/address/pass search via keyless Photon, biased toward current map center. */
export async function searchPlaces(query: string, bias?: Point2, signal?: AbortSignal): Promise<PlaceResult[]> {
    const q = query.trim()
    if (q.length < 2) return []
    const params = new URLSearchParams({ q, lang: 'de', limit: '5' })
    if (bias) {
        params.set('lon', bias[0].toFixed(4))
        params.set('lat', bias[1].toFixed(4))
    }
    const res = await fetch(`${PHOTON}/api?${params.toString()}`, { signal: signal ?? AbortSignal.timeout(6000) })
    if (!res.ok) return []
    const json = (await res.json()) as { features?: PhotonFeature[] }
    const out: PlaceResult[] = []
    for (const f of json.features ?? []) {
        const coords = f.geometry?.coordinates
        const p = f.properties
        if (!coords || !p) continue
        const name = (p.name || p.street || p.city || '').trim()
        if (!name) continue
        const detail = [p.city && p.city !== name ? p.city : '', p.state ?? '', p.country ?? '']
            .filter(Boolean)
            .join(', ')
        out.push({ name, detail, point: [coords[0], coords[1]], isPass: isPassFeature(p, name) })
    }
    return out
}

/** Clears the in-memory reverse-geocode cache (for tests). */
export function clearPlaceCache() {
    cache.clear()
}
