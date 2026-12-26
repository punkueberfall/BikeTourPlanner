const CACHE_TTL_MS = 10 * 60 * 1000
const MAX_SPAN_DEG = 4

const MOTORWAY_ROAD_RE = /^(?:A\d{1,3}[a-z]?|S\d{1,2}|M\d{1,2}|AP-\d+)$/i
const MOTORWAY_TEXT_RE =
    /\b(?:autobahn|schnellstra(?:ß|ss)e|autostra(?:ß|ss)e|autostrada|autoroute|motorway|expressway|autopista|autosnelweg)\b/i

/** True when a traffic incident belongs to a motorway/expressway where cycling is prohibited. */
export function isMotorwayIncident({ roadNumbers = [], title = '', detail = '', from = '', to = '' } = {}) {
    if (Array.isArray(roadNumbers) && roadNumbers.some(r => typeof r === 'string' && MOTORWAY_ROAD_RE.test(r.trim()))) {
        return true
    }
    const text = `${title} ${detail} ${from} ${to}`
    return MOTORWAY_TEXT_RE.test(text)
}

export function parseBbox(raw) {
    if (typeof raw !== 'string') return null
    const parts = raw.split(',').map(Number)
    if (parts.length !== 4 || !parts.every(Number.isFinite)) return null
    const [minLon, minLat, maxLon, maxLat] = parts
    if (minLon < -180 || maxLon > 180 || minLat < -90 || maxLat > 90) return null
    if (minLon >= maxLon || minLat >= maxLat) return null
    if (maxLon - minLon > MAX_SPAN_DEG || maxLat - minLat > MAX_SPAN_DEG) return null
    return [minLon, minLat, maxLon, maxLat]
}

const quantize = bbox => bbox.map((v, i) => (i < 2 ? Math.floor(v * 20) / 20 : Math.ceil(v * 20) / 20))

function extractCoords(geometry) {
    if (!geometry || !Array.isArray(geometry.coordinates)) return []
    if (geometry.type === 'Point') return [geometry.coordinates]
    if (geometry.type === 'LineString') return geometry.coordinates
    if (geometry.type === 'MultiLineString') return geometry.coordinates.flat()
    return []
}

export function normalizeTomTomIncidents(raw) {
    const list = Array.isArray(raw?.incidents) ? raw.incidents : []
    const out = []
    for (const item of list) {
        const p = item?.properties
        const coords = extractCoords(item?.geometry).filter(
            c => Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number',
        )
        if (!p || !coords.length) continue
        const cat = Number(p.iconCategory)
        const category = cat === 8 ? 'closed' : cat === 5 ? 'ice' : 'hazard'
        const events = Array.isArray(p.events) ? p.events.map(e => e?.description).filter(Boolean) : []
        const roadNumbers = Array.isArray(p.roadNumbers) ? p.roadNumbers : []
        const road = roadNumbers.length ? roadNumbers.join('/') : ''
        const span = [p.from, p.to].filter(Boolean).join(' – ')
        const title = events[0] || (category === 'closed' ? 'Straße gesperrt' : category === 'ice' ? 'Eis / Glätte' : 'Gefahrenstelle')
        const detail = [road, span].filter(Boolean).join(' · ')
        if (isMotorwayIncident({ roadNumbers, title, detail, from: p.from ?? '', to: p.to ?? '' })) continue
        out.push({
            id: String(p.id ?? `${coords[0][0].toFixed(4)},${coords[0][1].toFixed(4)}`),
            category,
            title,
            detail,
            coords,
        })
    }
    return out
}

/**
 * Server-side TomTom Traffic Incidents v5 proxy with quantized 10-minute cache.
 * Keeps TOMTOM_API_KEY strictly on the NAS; returns `{ enabled: false, incidents: [] }` when unset.
 */
export function createClosuresProxy({
    tomtomKey = process.env.TOMTOM_API_KEY || '',
    fetchImpl = globalThis.fetch,
} = {}) {
    /** @type {Map<string, { at: number; incidents: unknown[] }>} */
    const cache = new Map()

    const fetchClosures = async rawBbox => {
        const parsed = parseBbox(rawBbox)
        if (!parsed) return { status: 400, body: { error: 'Invalid bbox' } }
        if (!tomtomKey.trim()) return { status: 200, body: { enabled: false, provider: 'none', incidents: [] } }

        const q = quantize(parsed)
        const key = q.join(',')
        const hit = cache.get(key)
        if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
            return { status: 200, body: { enabled: true, provider: 'tomtom', cached: true, incidents: hit.incidents } }
        }

        const fields =
            '{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,from,to,roadNumbers,events{description,code,iconCategory}}}}'
        const params = new URLSearchParams({
            key: tomtomKey.trim(),
            bbox: key,
            categoryFilter: '8,5,3',
            language: 'de-DE',
            fields,
        })
        const url = `https://api.tomtom.com/traffic/services/5/incidentDetails?${params.toString()}`
        try {
            const res = await fetchImpl(url, { signal: AbortSignal.timeout(8000) })
            if (!res.ok) return { status: 502, body: { enabled: true, provider: 'tomtom', error: `Upstream ${res.status}`, incidents: [] } }
            const json = await res.json()
            const incidents = normalizeTomTomIncidents(json)
            cache.set(key, { at: Date.now(), incidents })
            if (cache.size > 120) cache.delete(cache.keys().next().value)
            return { status: 200, body: { enabled: true, provider: 'tomtom', cached: false, incidents } }
        } catch {
            return { status: 502, body: { enabled: true, provider: 'tomtom', error: 'Upstream unavailable', incidents: [] } }
        }
    }

    return { fetchClosures }
}
