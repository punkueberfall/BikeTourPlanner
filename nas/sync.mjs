import { createGuests } from './guests.mjs'
import { createHash, createPublicKey, timingSafeEqual, verify } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createClosuresProxy, createOsmClosures } from './closures.mjs'
import { createTileManager } from './tiles.mjs'

const MAX_BODY_BYTES = 20 * 1024 * 1024
const MAX_BROUTER_BODY_BYTES = 1 * 1024 * 1024
const MAX_TOURS = 5000
const MAX_DELETED = 10_000
const MAX_COORDS = 200_000
const MAX_STORES = 200
const TOMBSTONE_TTL_MS = 90 * 24 * 3600 * 1000
const JWKS_TTL_MS = 60 * 60 * 1000
const WAYS_SET = new Set(['any', 'quiet', 'side', 'bike', 'bikeonly'])
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v)
const isSafeKey = k => typeof k === 'string' && k.length > 0 && k.length <= 160 && !FORBIDDEN_KEYS.has(k)
const isNumber = v => typeof v === 'number' && Number.isFinite(v)
const isNonNeg = v => isNumber(v) && v >= 0
const isDate = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d/.test(v) && v.length <= 40
const isLonLat = p => Array.isArray(p) && isNumber(p[0]) && isNumber(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90

function cleanStringRecord(obj, valueCheck, maxEntries) {
    const keys = Object.keys(obj)
    if (keys.length > maxEntries) return null
    const out = Object.create(null)
    for (const k of keys) {
        if (!isSafeKey(k) || !valueCheck(obj[k])) return null
        out[k] = obj[k]
    }
    return out
}

/** Keep these field constraints in step with isTour in web/src/lib/store.ts. */
function isTour(t) {
    if (!isRecord(t)) return false
    if (
        typeof t.id !== 'string' ||
        !isSafeKey(t.id) ||
        t.id.length > 128 ||
        typeof t.name !== 'string' ||
        t.name.length > 200 ||
        !isDate(t.createdAt) ||
        (t.updatedAt !== undefined && !isDate(t.updatedAt)) ||
        typeof t.typeId !== 'string' ||
        t.typeId.length > 40 ||
        !isNumber(t.fidelity) ||
        t.fidelity < 0 ||
        t.fidelity > 100
    )
        return false
    if (t.ways !== undefined && (typeof t.ways !== 'string' || !WAYS_SET.has(t.ways))) return false
    if (!Array.isArray(t.rides) || t.rides.length > 2000 || !t.rides.every(isDate)) return false
    if (t.rideChanges !== undefined && (!isRecord(t.rideChanges) || !cleanStringRecord(t.rideChanges, isDate, 4000))) return false
    if (
        !Array.isArray(t.strokes) ||
        t.strokes.length > 2000 ||
        !t.strokes.every(s => Array.isArray(s) && s.length <= 50_000 && s.every(isLonLat))
    )
        return false
    const r = t.route
    if (!isRecord(r)) return false
    if (!isNonNeg(r.distance) || !isNonNeg(r.ascend) || !isNonNeg(r.descend)) return false
    if (!isRecord(r.surface) || Object.keys(r.surface).length > 20) return false
    if (!Array.isArray(r.coords) || r.coords.length < 2 || r.coords.length > MAX_COORDS) return false
    if (!r.coords.every(c => isLonLat(c) && isNumber(c[2]))) return false
    if (r.placeNames !== undefined) {
        if (!isRecord(r.placeNames)) return false
        const clean = cleanStringRecord(r.placeNames, v => typeof v === 'string' && v.length <= 160, 500)
        if (!clean) return false
    }
    if (r.sections !== undefined) {
        if (!Array.isArray(r.sections) || r.sections.length > 200_000) return false
        let previous = 0
        for (const section of r.sections) {
            if (!Array.isArray(section) || section.length !== 3) return false
            const [end, ground, road] = section
            if (!isNumber(end) || end <= previous || end > 1) return false
            if (!['paved', 'blocks', 'gravel', 'natural', 'unknown'].includes(ground)) return false
            if (!['main', 'regional', 'local', 'cycle', 'track', 'path', 'unknown'].includes(road)) return false
            previous = end
        }
        if (previous !== 1) return false
    }
    if (r.walking !== undefined) {
        if (!Array.isArray(r.walking)) return false
        let previousEnd = 0
        for (const span of r.walking) {
            if (!isRecord(span) || !isNonNeg(span.from) || !isNonNeg(span.to)) return false
            if (span.from < previousEnd || span.from >= span.to || span.to > r.distance) return false
            previousEnd = span.to
        }
    }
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
    if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.tours) || raw.tours.length > MAX_TOURS || !raw.tours.every(isTour))
        return null
    if (!isRecord(raw.deleted)) return null
    const deleted = cleanStringRecord(raw.deleted, isDate, MAX_DELETED)
    if (!deleted) return null
    if (raw.rider !== undefined && !isRider(raw.rider)) return null
    return {
        version: 1,
        tours: raw.tours,
        deleted,
        ...(raw.rider ? { rider: raw.rider } : {}),
    }
}

/** Tells versions of a tour apart (cyrb53); the browser has no crypto.subtle over plain HTTP. Same code in web/src/lib/sync.ts. */
const hashText = (text) => {
    let a = 0xdeadbeef
    let b = 0x41c6ce57
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i)
        a = Math.imul(a ^ c, 2654435761)
        b = Math.imul(b ^ c, 1597334677)
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
    return (b >>> 0).toString(36) + (a >>> 0).toString(36)
}

/** @type {WeakMap<object, string>} */
const hashes = new WeakMap()
const hashOf = tour => {
    if (!hashes.has(tour)) hashes.set(tour, hashText(JSON.stringify(tour)))
    return hashes.get(tour)
}

const tourTimestamp = t => t.updatedAt ?? t.createdAt

/** For each day the side that changed it last decides; without a recorded change a ride on either side counts. */
function mergeRides(a, b) {
    const rideChanges = { ...a.rideChanges }
    for (const [day, at] of Object.entries(b.rideChanges ?? {})) if (!(rideChanges[day] >= at)) rideChanges[day] = at
    const rides = [...new Set([...a.rides, ...b.rides])].sort().flatMap(day => {
        const [aAt, bAt] = [a.rideChanges?.[day] ?? '', b.rideChanges?.[day] ?? '']
        const [inA, inB] = [a.rides.filter(d => d === day), b.rides.filter(d => d === day)]
        return aAt > bAt || (aAt === bAt && inA.length >= inB.length) ? inA : inB
    })
    return { rides, ...(Object.keys(rideChanges).length ? { rideChanges } : {}) }
}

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
    const deleted = Object.create(null)

    for (const id of ids) {
        if (!isSafeKey(id)) continue
        const s = serverTours.get(id)
        const c = clientTours.get(id)
        const sDel = Object.hasOwn(server.deleted, id) ? server.deleted[id] : undefined
        const cDel = Object.hasOwn(client.deleted, id) ? client.deleted[id] : undefined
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
            const merged = mergeRides(loser, winner)
            let placeNames
            if (loser.route.placeNames || winner.route.placeNames) {
                placeNames = Object.create(null)
                for (const [k, v] of Object.entries(loser.route.placeNames ?? {})) if (isSafeKey(k)) placeNames[k] = v
                for (const [k, v] of Object.entries(winner.route.placeNames ?? {})) if (isSafeKey(k)) placeNames[k] = v
            }
            tours.push({
                ...winner,
                ...merged,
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

async function readBody(req, limit = MAX_BODY_BYTES) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
        size += chunk.length
        if (size > limit) throw Object.assign(new Error('Payload too large'), { status: 413 })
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

const b64url = s => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')

/**
 * Verifies a Cloudflare Access JWT (`Cf-Access-Jwt-Assertion`) using RS256 against
 * the team's JWKS keys (`https://<teamDomain>/cdn-cgi/access/certs`). Zero external deps.
 */
export function createCfAccessVerifier({ teamDomain = '', aud = '', fetchImpl = globalThis.fetch } = {}) {
    const cleanDomain = teamDomain.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '')
    const expectedAud = aud.trim()
    const enabled = Boolean(cleanDomain && expectedAud)
    // with only one of them the check would be off although somebody meant to switch it on
    if (!enabled && (cleanDomain || expectedAud)) throw new Error('Set both CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD, or neither.')
    let jwksCache = { at: 0, keys: [] }

    const loadKeys = async (force = false) => {
        if (!force && jwksCache.keys.length && Date.now() - jwksCache.at < JWKS_TTL_MS) return jwksCache.keys
        const res = await fetchImpl(`https://${cleanDomain}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(5000) })
        if (!res.ok) return jwksCache.keys
        const json = await res.json()
        const keys = Array.isArray(json?.keys) ? json.keys : []
        if (keys.length) jwksCache = { at: Date.now(), keys }
        return jwksCache.keys
    }

    const verifyToken = async (jwt, nowSec = Math.floor(Date.now() / 1000)) => {
        if (!enabled) return { ok: true, email: '' }
        if (typeof jwt !== 'string') return { ok: false, email: '' }
        const parts = jwt.split('.')
        if (parts.length !== 3) return { ok: false, email: '' }
        let header, payload
        try {
            header = JSON.parse(b64url(parts[0]).toString('utf8'))
            payload = JSON.parse(b64url(parts[1]).toString('utf8'))
        } catch {
            return { ok: false, email: '' }
        }
        if (header?.alg !== 'RS256' || typeof header?.kid !== 'string') return { ok: false, email: '' }
        const audList = Array.isArray(payload?.aud) ? payload.aud : [payload?.aud]
        if (!audList.includes(expectedAud)) return { ok: false, email: '' }
        if (typeof payload?.iss === 'string' && payload.iss !== `https://${cleanDomain}`) return { ok: false, email: '' }
        if (typeof payload?.exp !== 'number' || payload.exp <= nowSec) return { ok: false, email: '' }
        if (typeof payload?.nbf === 'number' && payload.nbf > nowSec + 60) return { ok: false, email: '' }

        const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`)
        const sig = b64url(parts[2])
        let keys = await loadKeys(false)
        let jwk = keys.find(k => k.kid === header.kid)
        if (!jwk) {
            keys = await loadKeys(true)
            jwk = keys.find(k => k.kid === header.kid)
        }
        if (!jwk) return { ok: false, email: '' }
        try {
            const key = createPublicKey({ key: jwk, format: 'jwk' })
            if (!verify('RSA-SHA256', signingInput, key, sig)) return { ok: false, email: '' }
        } catch {
            return { ok: false, email: '' }
        }
        const email = typeof payload?.email === 'string' ? payload.email.trim().toLowerCase() : ''
        return EMAIL_RE.test(email) ? { ok: true, email } : { ok: false, email: '' }
    }

    return { enabled, verifyToken }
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
    cfTeamDomain = process.env.CF_ACCESS_TEAM_DOMAIN || '',
    cfAud = process.env.CF_ACCESS_AUD || '',
    // true: believe the e-mail header, false: ignore it, undefined: refuse it, because anybody could have sent it
    trustCfHeaders = { true: true, false: false }[process.env.TRUST_CF_HEADERS],
    tomtomKey = process.env.TOMTOM_API_KEY || '',
    brouterUpstream = process.env.BROUTER_UPSTREAM || '',
    segmentsDir = process.env.SEGMENTS_DIR || '',
    tileBaseUrl = process.env.TILE_BASE_URL || 'https://brouter.de/brouter/segments4',
    guestOrigin = process.env.GUEST_ORIGIN || '',
    guestAdminKey = process.env.GUEST_ADMIN_KEY || '',
    guestFeedback = process.env.GUEST_FEEDBACK_EMAIL || '',
    startupTiles = '',
    autoDownloadTiles = process.env.AUTO_DOWNLOAD_TILES !== 'false',
    fetchImpl = globalThis.fetch,
} = {}) {
    const tiles = createTileManager({ segmentsDir, tileBaseUrl, enabled: autoDownloadTiles, fetchImpl })
    const closures = createClosuresProxy({ tomtomKey, fetchImpl })
    const osmClosures = createOsmClosures({ fetchImpl })
    const cfVerifier = createCfAccessVerifier({ teamDomain: cfTeamDomain, aud: cfAud, fetchImpl })

    const guests = guestOrigin || guestAdminKey ? createGuests({
        dataDir, origin: guestOrigin, adminKey: guestAdminKey, feedback: guestFeedback, tokenMatches, readBody,
        upstream: brouterUpstream, fetchImpl, closures, osmClosures,
    }) : null

    /** Per-user store cache & serialized write queue keyed by resolved file path. */
    const stores = new Map()
    const getStore = file => {
        let entry = stores.get(file)
        if (!entry) {
            if (stores.size >= MAX_STORES) {
                const oldestKey = stores.keys().next().value
                if (oldestKey) stores.delete(oldestKey)
            }
            entry = { cached: null, etag: '', queue: Promise.resolve() }
            stores.set(file, entry)
        }
        return entry
    }

    const enqueue = (entry, task) => {
        // Keep queue alive even if a single task rejects so subsequent requests are never poisoned
        const next = entry.queue.then(task)
        entry.queue = next.catch(() => {})
        return next
    }

    const computeEtag = body =>
        `W/"${body.length}-${Buffer.from(body).reduce((a, b) => (a * 31 + b) >>> 0, 0).toString(16)}"`

    const load = async file => {
        const entry = getStore(file)
        if (entry.cached) return entry
        let stored = { version: 1, tours: [], deleted: Object.create(null) }
        try {
            stored = validatePayload(JSON.parse(await readFile(file, 'utf8')))
            if (!stored) throw new Error('unexpected content')
        } catch (e) {
            // only a missing file is an empty store; anything else would be overwritten by the next sync
            if (e?.code !== 'ENOENT') {
                console.error(`[sync] ${file} is not readable (${e?.message}). Nothing is changed; restore it from ${file}.1`)
                throw e
            }
        }
        entry.cached = stored
        entry.etag = computeEtag(JSON.stringify(entry.cached))
        return entry
    }

    const persist = async (file, next) => {
        const entry = getStore(file)
        await mkdir(dirname(file), { recursive: true })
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
        if (res.writableEnded) return
        res.writeHead(status, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            ...extraHeaders,
        })
        res.end(body)
    }

    const resolveUser = async headers => {
        if (cfVerifier.enabled) {
            const rawJwt = headers['cf-access-jwt-assertion']
            const jwt = Array.isArray(rawJwt) ? rawJwt[0] : rawJwt
            const check = await cfVerifier.verifyToken(jwt)
            return check.ok ? { ok: true, email: check.email } : { ok: false, email: '' }
        }
        const email = extractCfUser(headers)
        if (email && trustCfHeaders === undefined) {
            console.error('[sync] refused an unverified Cloudflare Access e-mail. Set CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD.')
            throw new Error('Unverified user')
        }
        return { ok: true, email: trustCfHeaders ? email : '' }
    }

    const server = createServer((req, res) => {
        let url
        try {
            url = new URL(req.url ?? '/', 'http://localhost')
        } catch {
            return respond(res, 400, JSON.stringify({ error: 'Invalid URL' }))
        }
        if (url.pathname === '/api/invites') {
            if (!guests) return respond(res, 404, '{}')
            if (req.method === 'GET') return respond(res, 204, '')
            guests.manage(req, res).catch(() => respond(res, 500, '{}'))
            return
        }
        if (url.pathname === '/api/health' && (req.method === 'GET' || req.method === 'HEAD')) {
            return respond(res, 200, JSON.stringify({ ok: true }))
        }
        if (url.pathname === '/brouter' && brouterUpstream) {
            ;(async () => {
                try {
                    const body = req.method === 'POST' ? await readBody(req, MAX_BROUTER_BODY_BYTES) : ''
                    const result = await tiles.proxyBrouter({
                        upstream: brouterUpstream,
                        method: req.method ?? 'GET',
                        search: url.search,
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
            tiles
                .listTiles()
                .then(info => respond(res, 200, JSON.stringify(info)))
                .catch(() => respond(res, 500, JSON.stringify({ error: 'Tile listing failed' })))
            return
        }
        if (url.pathname === '/api/closures' && req.method === 'GET') {
            closures
                .fetchClosures(url.searchParams.get('bbox'))
                .then(r => respond(res, r.status, JSON.stringify(r.body)))
                .catch(() => respond(res, 502, JSON.stringify({ error: 'Closures check failed' })))
            return
        }

        if (url.pathname === '/api/osm-closures' && req.method === 'GET') {
            osmClosures(url.searchParams.get('bbox')).then(r => respond(res, r.status, JSON.stringify(r.body)))
            return
        }

        if (url.pathname === '/api/tours' && req.method === 'GET') {
            ;(async () => {
                try {
                    const user = await resolveUser(req.headers)
                    if (!user.ok) return respond(res, 401, JSON.stringify({ error: 'Invalid Cloudflare Access JWT' }))
                    const file = userStoreFile(dataDir, user.email, primaryUser)
                    const userHeader = user.email ? { 'X-Sync-User': user.email } : {}
                    const entry = getStore(file)
                    await enqueue(entry, async () => {
                        const loaded = await load(file)
                        if (req.headers['if-none-match'] === loaded.etag) {
                            res.writeHead(304, { ETag: loaded.etag, 'Cache-Control': 'no-store', ...userHeader })
                            res.end()
                            return
                        }
                        respond(res, 200, JSON.stringify(loaded.cached), { ETag: loaded.etag, ...userHeader })
                    })
                } catch {
                    respond(res, 500, JSON.stringify({ error: 'Failed to load tours' }))
                }
            })()
            return
        }
        if (url.pathname === '/api/tours/sync' && req.method === 'POST') {
            ;(async () => {
                try {
                    const user = await resolveUser(req.headers)
                    if (!user.ok) return respond(res, 401, JSON.stringify({ error: 'Invalid Cloudflare Access JWT' }))
                    // Read & validate request body BEFORE entering the per-user queue so slow clients never block others
                    const text = await readBody(req, MAX_BODY_BYTES)
                    let rawJson
                    try {
                        rawJson = JSON.parse(text)
                    } catch {
                        return respond(res, 400, JSON.stringify({ error: 'Invalid JSON' }))
                    }
                    const parsed = validatePayload(rawJson)
                    // hashes of the tours the browser has; it gets only what differs and is told what to send
                    const known = isRecord(rawJson?.known) ? cleanStringRecord(rawJson.known, v => typeof v === 'string', MAX_TOURS) : undefined
                    if (!parsed || known === null) return respond(res, 400, JSON.stringify({ error: 'Invalid sync payload' }))
                    const file = userStoreFile(dataDir, user.email, primaryUser)
                    const userHeader = user.email ? { 'X-Sync-User': user.email } : {}
                    // the browser says whose tours it sends; after a change of account they must not end up here
                    const expected = req.headers['x-sync-expect']
                    if (expected && user.email && expected !== user.email)
                        return respond(res, 409, JSON.stringify({ error: 'Different user' }), userHeader)
                    const entry = getStore(file)
                    await enqueue(entry, async () => {
                        const loaded = await load(file)
                        const before = JSON.stringify(loaded.cached)
                        const merged = mergePayloads(loaded.cached, parsed)
                        // two valid sides can exceed a limit together, and such a file could not be read again
                        if (!validatePayload(merged)) throw Object.assign(new Error('Store too large'), { status: 413 })
                        const after = JSON.stringify(merged)
                        const saved = after !== before ? await persist(file, merged) : { body: after, etag: loaded.etag }
                        if (!known) return respond(res, 200, saved.body, { ETag: saved.etag, ...userHeader })
                        const stored = new Map(merged.tours.map(t => [t.id, hashOf(t)]))
                        const answer = {
                            ...merged,
                            tours: merged.tours.filter(t => known[t.id] !== stored.get(t.id)),
                            need: Object.keys(known).filter(id => known[id] !== stored.get(id)),
                        }
                        respond(res, 200, JSON.stringify(answer), userHeader)
                    })
                } catch (e) {
                    const status = e?.status === 413 ? 413 : 500
                    respond(res, status, JSON.stringify({ error: status === 413 ? 'Payload too large' : 'Sync failed' }))
                }
            })()
            return
        }
        respond(res, 404, JSON.stringify({ error: 'Not found' }))
    })

    if (startupTiles.trim()) {
        server.once('listening', () => {
            tiles.preload(startupTiles).catch(err => console.error('[tiles] startup failed:', err.message))
        })
    }
    // Dedicated listener. No guest request ever reaches the private sync handler.
    server.guestServer = guests?.server
    server.headersTimeout = 15_000
    server.requestTimeout = 125_000
    return server
}

// Start server when run directly (not imported by tests)
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    const port = Number(process.env.PORT ?? 8790)
    const server = createSyncServer({ startupTiles: process.env.TILES })
    server.guestServer?.listen(8791, '0.0.0.0')
    server.listen(port, '0.0.0.0', () => {
        console.log(`BikeTourPlanner sync listening on :${port}`)
        if (!process.env.CF_ACCESS_TEAM_DOMAIN && process.env.TRUST_CF_HEADERS === 'true') {
            console.log(
                '[security] TRUST_CF_HEADERS=true: everybody who reaches this port directly can read and change the tours of any user.',
            )
        }
    })
}
