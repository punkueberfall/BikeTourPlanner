import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { createTileManager } from './tiles.mjs'

const DAY = 86400000
const digest = value => createHash('sha256').update(value).digest('base64url')
const cookie = '__Host-bike-guest'
const validKey = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)
const json = (res, status, data = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(data))
}

// A single sync process owns this small registry. No await between read, replace and commit.
// The invitation, browser cookie and on-disk verifier are three distinct values.
export function createGuests({ dataDir, origin, adminKey, feedback = '', now = () => Date.now(), readBody,
    tokenMatches, upstream, fetchImpl, closures, osmClosures }) {
    const rawOrigins = typeof origin === 'string'
        ? origin.split(',').map(part => part.trim()).filter(Boolean)
        : []
    if (rawOrigins.length === 0 || !/^[A-Za-z0-9_-]{32,128}$/.test(adminKey || ''))
        throw new Error('Check GUEST_ORIGIN and GUEST_ADMIN_KEY')
    const originsByHost = new Map()
    for (const entry of rawOrigins) {
        const site = new URL(entry)
        if (site.protocol !== 'https:' || site.origin !== entry || site.port || !site.hostname.includes('.'))
            throw new Error('Check GUEST_ORIGIN and GUEST_ADMIN_KEY')
        originsByHost.set(site.host, site.origin)
    }
    const primaryOrigin = rawOrigins[0]
    if (feedback && !/^[\w.+-]+@[\w.-]+\.[a-z]+$/i.test(feedback)) throw new Error('Invalid GUEST_FEEDBACK_EMAIL')
    const file = join(dataDir, 'guest-links.json')
    let links = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []
    if (!Array.isArray(links) || links.some(l => !l || !validKey(l.verifier) || !Number.isSafeInteger(l.expires)))
        throw new Error('Invalid guest registry')
    const commit = next => {
        mkdirSync(dataDir, { recursive: true })
        writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600, flush: true })
        renameSync(file + '.tmp', file)
        links = next
    }
    const body = async req => {
        if (req.headers['content-type'] !== 'application/json') throw new Error('Expected JSON')
        return JSON.parse(await readBody(req, 2048))
    }
    const manage = async (req, res) => {
        if (!tokenMatches(adminKey, req.headers.authorization)) return json(res, 403)
        if (req.method !== 'POST') return json(res, 405)
        let command
        try { command = await body(req) } catch { return json(res, 400) }
        const { action, id, label, days } = command ?? {}
        let url
        if (action === 'create' || action === 'extend') {
            if (!Number.isInteger(days) || days < 1 || days > 365) return json(res, 400)
        }
        if (action === 'create') {
            if (typeof label !== 'string' || label.length > 60) return json(res, 400)
            if (links.length >= 200) return json(res, 409)
            const key = randomBytes(32).toString('base64url')
            const link = { id: randomBytes(12).toString('hex'), label: label.trim(),
                verifier: digest(digest(key)), expires: now() + days * DAY, lastUsed: null }
            commit([link, ...links])
            url = primaryOrigin + '/#invite=' + key
        } else if (action === 'extend' || action === 'revoke') {
            if (!links.some(l => l.id === id)) return json(res, 404)
            if (action === 'revoke') commit(links.filter(l => l.id !== id))
            else commit(links.map(l => l.id === id ? { ...l, expires: Math.max(l.expires, now()) + days * DAY } : l))
        } else if (action !== 'list') return json(res, 400)
        json(res, 200, { url, links: links.map(({ id, label, expires, lastUsed }) => ({ id, label, expires, lastUsed })) })
    }

    // Only installed regions. A forwarded link must not initiate large disk downloads.
    const router = createTileManager({ enabled: false, segmentsDir: '', fetchImpl })
    let active = 0
    const handle = async (req, res) => {
        const matchedOrigin = originsByHost.get(req.headers.host)
        if (!matchedOrigin || (req.headers.origin && req.headers.origin !== matchedOrigin) ||
            (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])))
            return json(res, 403)
        const url = new URL(req.url, matchedOrigin)
        const path = url.pathname
        const redeem = path === '/api/guest/session' && req.method === 'POST'
        let session = req.headers.cookie?.split(/;\s*/).find(c => c.startsWith(cookie + '='))?.slice(cookie.length + 1)
        if (redeem) {
            let key
            try { key = (await body(req))?.key } catch { return json(res, 400) }
            if (!validKey(key)) return json(res, 403)
            session = digest(key)
        }
        const verifier = validKey(session) && digest(session)
        const link = links.find(l => l.verifier === verifier && l.expires > now())
        if (!link) return json(res, 403)
        if (path === '/api/guest/session' && (redeem || req.method === 'GET')) {
            if (redeem) {
                commit(links.map(l => l === link ? { ...l, lastUsed: now() } : l))
                res.setHeader('Set-Cookie', cookie + '=' + session + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000')
            }
            return json(res, 200, { expires: link.expires, feedback })
        }
        if (active >= 24) return json(res, 429)
        active++
        try {
            if (path === '/brouter' && req.method === 'GET' && !url.search && upstream) {
                const probe = await fetchImpl(upstream + '/robots.txt', { signal: AbortSignal.timeout(4000) })
                await probe.body?.cancel()
                return json(res, probe.ok ? 200 : 502)
            }
            if (path === '/brouter' && req.method === 'POST' && upstream) {
                const data = await readBody(req, 1024 * 1024)
                if (!links.some(l => l.verifier === verifier && l.expires > now())) return json(res, 403)
                const result = await router.proxyBrouter({ upstream, method: 'POST', search: '',
                    headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: data })
                res.writeHead(result.status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
                return res.end(result.text)
            }
            const bbox = url.searchParams.get('bbox')
            if (req.method === 'GET' && path === '/api/closures') {
                const result = await closures.fetchClosures(bbox)
                return json(res, result.status, result.body)
            }
            if (req.method === 'GET' && path === '/api/osm-closures') {
                const result = await osmClosures(bbox)
                return json(res, result.status, result.body)
            }
            return json(res, 404)
        } finally { active-- }
    }
    const server = createServer((req, res) => {
        handle(req, res).catch(e => json(res, e.status === 413 ? 413 : 502))
    })
    return { server, manage }
}
