import { createHash, timingSafeEqual } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createClosuresProxy } from './closures.mjs'
import { createTileManager } from './tiles.mjs'

const MAX_BODY_BYTES = 20 * 1024 * 1024
const TOMBSTONE_TTL_MS = 90 * 24 * 3600 * 1000
const WAYS_SET = new Set(['any', 'quiet', 'side', 'bike', 'bikeonly'])
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v)
const isNumber = v => typeof v === 'number' && Number.isFinite(v)
const isNonNeg = v => isNumber(v) && v >= 0
const isDate = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d/.test(v)
const isLonLat = p => Array.isArray(p) && isNumber(p[0]) && isNumber(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90

function isTour(t) {
    if (!isRecord(t)) return false
    if (
        typeof t.id !== 'string' ||
        !t.id.length ||
        typeof t.name !== 'string' ||
        !isDate(t.createdAt) ||
        (t.updatedAt !== undefined && !isDate(t.updatedAt)) ||
        typeof t.typeId !== 'string' ||
        !isNumber(t.fidelity) ||
        t.fidelity < 0 ||
        t.fidelity > 100
    )
        return false
    if (t.ways !== undefined && (typeof t.ways !== 'string' || !WAYS_SET.has(t.ways))) return false
    if (!Array.isArray(t.rides) || !t.rides.every(isDate)) return false
    if (!Array.isArray(t.strokes) || !t.strokes.every(s => Array.isArray(s) && s.every(isLonLat))) return false
    const r = t.route
    if (!isRecord(r)) return false
    if (!isNonNeg(r.distance) || !isNonNeg(r.ascend) || !isNonNeg(r.descend)) return false
    if (!isRecord(r.surface)) return false
    if (!Array.isArray(r.coords) || r.coords.length < 2) return false
    if (!r.coords.every(c => isLonLat(c) && isNumber(c[2]))) return false
    if (r.placeNames !== undefined && (!isRecord(r.placeNames) || !Object.values(r.placeNames).every(v => typeof v === 'string')))
        return false
    return true
}

function isRider(r) {
    return (
        isRecord(r) &&
        isNumber(r.ftp) &&
        r.ftp >= 80 &&
        r.ftp <= 500 &&
        isNumber(r.weight) &&
        r.weight >= 40 &&
        r.weight <= 160 &&
        isDate(r.updatedAt)
    )
}

export function validatePayload(raw) {
    if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.tours) || !raw.tours.every(isTour)) return null
    if (!isRecord(raw.deleted) || !Object.values(raw.deleted).every(isDate)) return null
    if (raw.rider !== undefined && !isRider(raw.rider)) return null
    return {
        version: 1,
        tours: raw.tours,
        deleted: raw.deleted,
        ...(raw.rider ? { rider: raw.rider } : {}),
    }
}

const tourTimestamp = t => t.updatedAt ?? t.createdAt

export function mergePayloads(server, client, nowMs = Date.now()) {
    const serverTours = new Map(server.tours.map(t => [t.id, t]))
    const clientTours = new Map(client.tours.map(t => [t.id, t]))
    const ids = new Set([
        ...serverTours.keys(),
        ...clientTours.keys(),
        ...Object.keys(server.deleted),
        ...Object.keys(client.deleted),
    ])
    const cutoff = new Date(nowMs - TOMBSTONE_TTL_MS).toISOString()
    const tours = []
    const deleted = {}

    for (const id of ids) {
        const s = serverTours.get(id)
        const c = clientTours.get(id)
        const sDel = server.deleted[id]
        const cDel = client.deleted[id]
        const delAt = sDel && cDel ? (sDel >= cDel ? sDel : cDel) : (sDel ?? cDel)
        const sAt = s ? tourTimestamp(s) : ''
        const cAt = c ? tourTimestamp(c) : ''
        const latestTour = sAt >= cAt ? sAt : cAt

        if (delAt && (!latestTour || delAt > latestTour)) {
            if (delAt >= cutoff) deleted[id] = delAt
            continue
        }
        if (s && c) {
            const winner = cAt > sAt ? c : s
            const loser = winner === c ? s : c
            const rides = [...new Set([...loser.rides, ...winner.rides])].sort()
            const placeNames =
                loser.route.placeNames || winner.route.placeNames
                    ? { ...(loser.route.placeNames ?? {}), ...(winner.route.placeNames ?? {}) }
                    : undefined
            const updatedAt = winner.updatedAt ?? (rides.length > winner.rides.length ? new Date(nowMs).toISOString() : winner.createdAt)
            tours.push({
                ...winner,
                updatedAt,
                rides,
                route: placeNames ? { ...winner.route, placeNames } : winner.route,
            })
        } else {
            const only = c ?? s
            if (only) tours.push(only)
        }
    }
    tours.sort((a, b) => b.createdAt.localeCompare(a.createdAt))

    let rider = server.rider
    if (client.rider && (!rider || client.rider.updatedAt > rider.updatedAt)) rider = client.rider

    return {
        version: 1,
        tours,
        deleted,
        ...(rider ? { rider } : {}),
    }
}

function tokenMatches(expected, header) {
    if (!expected) return true
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false
    const provided = Buffer.from(header.slice(7))
    const target = Buffer.from(expected)
    return provided.length === target.length && timingSafeEqual(provided, target)
}

async function readBody(req) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
        size += chunk.length
        if (size > MAX_BODY_BYTES) throw Object.assign(new Error('Payload too large'), { status: 413 })
        chunks.push(chunk)
    }
    return Buffer.concat(chunks).toString('utf8')
}

export function extractCfUser(headers) {
    const raw = headers['cf-access-authenticated-user-email']
    const val = Array.isArray(raw) ? raw[0] : raw
    if (typeof val !== 'string') return ''
    const email = val.trim().toLowerCase()
    return EMAIL_RE.test(email) ? email : ''
}

export function userStoreFile(dataDir, email, primaryUser = '') {
    const primary = primaryUser.trim().toLowerCase()
    if (!email || (primary && email === primary)) return join(dataDir, 'tours.json')
    const hash = createHash('sha256').update(email).digest('hex').slice(0, 24)
    return join(dataDir, 'users', `${hash}.json`)
}

export function createSyncServer({
    dataDir = process.env.DATA_DIR || '/data',
    token = process.env.SYNC_TOKEN || '',
    primaryUser = process.env.PRIMARY_USER || '',
    tomtomKey = process.env.TOMTOM_API_KEY || '',
    brouterUpstream = process.env.BROUTER_UPSTREAM || '',
    segmentsDir = process.env.SEGMENTS_DIR || '',
    tileBaseUrl = process.env.TILE_BASE_URL || 'https://brouter.de/brouter/segments4',
    autoDownloadTiles = process.env.AUTO_DOWNLOAD_TILES !== 'false',
    fetchImpl = globalThis.fetch,
} = {}) {
    const tiles = createTileManager({ segmentsDir, tileBaseUrl, enabled: autoDownloadTiles, fetchImpl })
    const closures = createClosuresProxy({ tomtomKey, fetchImpl })

    /** Per-user store cache & serialized write queue keyed by resolved file path. */
    const stores = new Map()
    const getStore = file => {
        let entry = stores.get(file)
        if (!entry) {
            entry = { cached: null, etag: '', queue: Promise.resolve() }
            stores.set(file, entry)
        }
        return entry
    }

    const computeEtag = body =>
        `W/"${body.length}-${Buffer.from(body).reduce((a, b) => (a * 31 + b) >>> 0, 0).toString(16)}"`

    const load = async file => {
        const entry = getStore(file)
        if (entry.cached) return entry
        try {
            const raw = JSON.parse(await readFile(file, 'utf8'))
            entry.cached = validatePayload(raw) ?? { version: 1, tours: [], deleted: {} }
        } catch {
            entry.cached = { version: 1, tours: [], deleted: {} }
        }
        entry.etag = computeEtag(JSON.stringify(entry.cached))
        return entry
    }

    const persist = async (file, next) => {
        const entry = getStore(file)
        await mkdir(dirname(file), { recursive: true })
        // Rotate up to 3 backups before replacing the user's file
        for (const n of [2, 1]) {
            await copyFile(`${file}.${n}`, `${file}.${n + 1}`).catch(() => {})
        }
        await copyFile(file, `${file}.1`).catch(() => {})
        const tmp = `${file}.tmp.${process.pid}.${Date.now()}`
        const body = JSON.stringify(next)
        await writeFile(tmp, body, 'utf8')
        await rename(tmp, file)
        entry.cached = next
        entry.etag = computeEtag(body)
        return { body, etag: entry.etag }
    }

    const respond = (res, status, body, extraHeaders = {}) => {
        res.writeHead(status, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            ...extraHeaders,
        })
        res.end(body)
    }

    return createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://localhost')
        if (url.pathname === '/api/health' && (req.method === 'GET' || req.method === 'HEAD')) {
            return respond(res, 200, JSON.stringify({ ok: true }))
        }
        if (url.pathname === '/brouter' && brouterUpstream) {
            ;(async () => {
                try {
                    const body = req.method === 'POST' ? await readBody(req) : ''
                    const result = await tiles.proxyBrouter({
                        upstream: brouterUpstream,
                        method: req.method ?? 'GET',
                        headers: req.headers,
                        body,
                    })
                    const extra = result.downloaded.length ? { 'X-Downloaded-Tiles': result.downloaded.join(',') } : {}
                    res.writeHead(result.status, {
                        'Content-Type': result.contentType,
                        'Cache-Control': 'no-store',
                        ...extra,
                    })
                    res.end(result.text)
                } catch (e) {
                    const status = e?.status === 413 ? 413 : 502
                    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' })
                    res.end(status === 413 ? 'Payload too large' : 'BRouter upstream unavailable')
                }
            })()
            return
        }
        if (!tokenMatches(token, req.headers.authorization)) {
            return respond(res, 401, JSON.stringify({ error: 'Unauthorized' }))
        }
        if (url.pathname === '/api/tiles' && req.method === 'GET') {
            tiles.listTiles().then(info => respond(res, 200, JSON.stringify(info)))
            return
        }
        if (url.pathname === '/api/closures' && req.method === 'GET') {
            closures.fetchClosures(url.searchParams.get('bbox')).then(r => respond(res, r.status, JSON.stringify(r.body)))
            return
        }

        const cfUser = extractCfUser(req.headers)
        const file = userStoreFile(dataDir, cfUser, primaryUser)
        const userHeader = cfUser ? { 'X-Sync-User': cfUser } : {}
        const entry = getStore(file)

        if (url.pathname === '/api/tours' && req.method === 'GET') {
            entry.queue = entry.queue.then(async () => {
                const loaded = await load(file)
                if (req.headers['if-none-match'] === loaded.etag) {
                    res.writeHead(304, { ETag: loaded.etag, 'Cache-Control': 'no-store', ...userHeader })
                    res.end()
                    return
                }
                respond(res, 200, JSON.stringify(loaded.cached), { ETag: loaded.etag, ...userHeader })
            })
            return
        }
        if (url.pathname === '/api/tours/sync' && req.method === 'POST') {
            entry.queue = entry.queue.then(async () => {
                try {
                    const text = await readBody(req)
                    const parsed = validatePayload(JSON.parse(text))
                    if (!parsed) return respond(res, 400, JSON.stringify({ error: 'Invalid sync payload' }))
                    const loaded = await load(file)
                    const before = JSON.stringify(loaded.cached)
                    const merged = mergePayloads(loaded.cached, parsed)
                    const after = JSON.stringify(merged)
                    const saved = after !== before ? await persist(file, merged) : { body: after, etag: loaded.etag }
                    respond(res, 200, saved.body, { ETag: saved.etag, ...userHeader })
                } catch (e) {
                    const status = e?.status === 413 ? 413 : 400
                    respond(res, status, JSON.stringify({ error: status === 413 ? 'Payload too large' : 'Invalid JSON' }))
                }
            })
            return
        }
        respond(res, 404, JSON.stringify({ error: 'Not found' }))
    })
}

// Start server when run directly (not imported by tests)
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    const port = Number(process.env.PORT ?? 8790)
    const server = createSyncServer()
    server.listen(port, '0.0.0.0', () => {
        console.log(`BikeTourPlanner sync listening on :${port}`)
    })
}
