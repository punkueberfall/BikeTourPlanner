import { createWriteStream } from 'node:fs'
import { chmod, mkdir, readdir, rename, stat, statfs, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const TILE_RE = /^[EW]\d{1,3}_[NS]\d{1,2}$/
const MISSING_RE = /datafile\s+([EW]\d{1,3}_[NS]\d{1,2})\.rd5\s+not found/i
const NEGATIVE_TTL_MS = 24 * 3600 * 1000
const MAX_RETRIES_PER_REQUEST = 4
const MAX_NOT_FOUND_CACHE = 1000
const DEFAULT_MAX_TILE_BYTES = 450 * 1024 * 1024

export const isValidTile = name => typeof name === 'string' && TILE_RE.test(name)

export function tileFromError(text) {
    const m = typeof text === 'string' ? MISSING_RE.exec(text) : null
    return m && isValidTile(m[1]) ? m[1] : null
}

/**
 * On-demand BRouter .rd5 tile manager:
 * - Deduplicates concurrent downloads for the same tile
 * - Streams directly to disk (.part -> atomic rename) with low RAM footprint
 * - Rejects HTML/text error responses and enforces a hard byte cap
 * - Cleans up stale .part orphan files on startup
 * - Caches upstream 404s (e.g. open ocean) for 24 h
 * - Checks free disk space before downloading
 */
export function createTileManager({
    segmentsDir = process.env.SEGMENTS_DIR || '',
    tileBaseUrl = process.env.TILE_BASE_URL || 'https://brouter.de/brouter/segments4',
    enabled = process.env.AUTO_DOWNLOAD_TILES !== 'false',
    minFreeMb = Number(process.env.MIN_FREE_DISK_MB ?? 500),
    maxTileBytes = DEFAULT_MAX_TILE_BYTES,
    minTileBytes = 1024,
    fetchImpl = globalThis.fetch,
} = {}) {
    /** @type {Map<string, Promise<'ok' | 'not-found' | 'disk-full' | 'error'>>} */
    const inFlight = new Map()
    /** @type {Map<string, number>} */
    const notFound = new Map()

    // Best-effort cleanup of orphaned .part files left by previous container restarts
    if (segmentsDir) {
        readdir(segmentsDir)
            .then(entries =>
                Promise.all(
                    entries
                        .filter(f => f.includes('.rd5.part.'))
                        .map(f => unlink(join(segmentsDir, f)).catch(() => {})),
                ),
            )
            .catch(() => {})
    }

    const rememberMiss = tile => {
        notFound.set(tile, Date.now())
        if (notFound.size > MAX_NOT_FOUND_CACHE) notFound.delete(notFound.keys().next().value)
    }

    const hasSpace = async () => {
        if (!segmentsDir || minFreeMb <= 0) return true
        try {
            const fs = await statfs(segmentsDir)
            const freeMb = (fs.bavail * fs.bsize) / (1024 * 1024)
            return freeMb >= minFreeMb
        } catch {
            return true
        }
    }

    const ensureTile = async tile => {
        if (!enabled || !segmentsDir || !isValidTile(tile)) return 'error'
        const cachedMiss = notFound.get(tile)
        if (cachedMiss && Date.now() - cachedMiss < NEGATIVE_TTL_MS) return 'not-found'

        const target = join(segmentsDir, `${tile}.rd5`)
        try {
            const info = await stat(target)
            if (info.size >= minTileBytes) return 'ok'
        } catch {
            // tile not on disk yet
        }

        const existing = inFlight.get(tile)
        if (existing) return existing

        const job = (async () => {
            if (!(await hasSpace())) return 'disk-full'
            await mkdir(segmentsDir, { recursive: true })
            const part = join(segmentsDir, `${tile}.rd5.part.${process.pid}.${Date.now()}`)
            try {
                const url = `${tileBaseUrl.replace(/\/$/, '')}/${tile}.rd5`
                const res = await fetchImpl(url, { signal: AbortSignal.timeout(90_000) })
                if (res.status === 404) {
                    rememberMiss(tile)
                    return 'not-found'
                }
                if (!res.ok || !res.body) return 'error'
                const ct = (res.headers?.get('content-type') ?? '').toLowerCase()
                if (ct.startsWith('text/html') || ct.startsWith('application/json')) return 'error'
                const declaredLen = Number(res.headers?.get('content-length') ?? 0)
                if (Number.isFinite(declaredLen) && declaredLen > maxTileBytes) return 'error'

                let bytes = 0
                const limiter = new Transform({
                    transform(chunk, _enc, cb) {
                        bytes += chunk.length
                        if (bytes > maxTileBytes) cb(new Error('Tile exceeds maximum allowed size'))
                        else cb(null, chunk)
                    },
                })
                await pipeline(Readable.fromWeb(res.body), limiter, createWriteStream(part))
                const info = await stat(part)
                if (info.size < minTileBytes) {
                    await unlink(part).catch(() => {})
                    return 'error'
                }
                await chmod(part, 0o644).catch(() => {})
                await rename(part, target)
                console.log(`[tiles] downloaded ${tile}.rd5 (${(info.size / (1024 * 1024)).toFixed(1)} MB)`)
                return 'ok'
            } catch (e) {
                console.error(`[tiles] failed ${tile}.rd5:`, e?.message ?? e)
                await unlink(part).catch(() => {})
                return 'error'
            } finally {
                inFlight.delete(tile)
            }
        })()

        inFlight.set(tile, job)
        return job
    }

    const listTiles = async () => {
        if (!segmentsDir) return { enabled: false, tiles: [], downloading: [], totalBytes: 0 }
        try {
            const entries = await readdir(segmentsDir)
            const rd5 = entries.filter(f => f.endsWith('.rd5')).sort()
            let totalBytes = 0
            for (const f of rd5) {
                const s = await stat(join(segmentsDir, f)).catch(() => null)
                if (s) totalBytes += s.size
            }
            return {
                enabled,
                tiles: rd5.map(f => f.slice(0, -4)),
                downloading: [...inFlight.keys()],
                totalBytes,
            }
        } catch {
            return { enabled, tiles: [], downloading: [...inFlight.keys()], totalBytes: 0 }
        }
    }

    /**
     * Proxies a BRouter request to `upstream`, automatically downloading missing .rd5 tiles
     * and retrying up to MAX_RETRIES_PER_REQUEST times for cross-tile routes.
     */
    const proxyBrouter = async ({ upstream, method, search = '', headers, body }) => {
        const downloaded = []
        const forward = async () => {
            const fwdHeaders = {}
            if (headers['content-type']) fwdHeaders['content-type'] = headers['content-type']
            const res = await fetchImpl(`${upstream.replace(/\/$/, '')}/brouter${search}`, {
                method,
                headers: fwdHeaders,
                body: method === 'POST' ? body : undefined,
                signal: AbortSignal.timeout(35_000),
            })
            const text = await res.text()
            return {
                status: res.status,
                contentType: res.headers.get('content-type') ?? 'text/plain; charset=utf-8',
                text,
            }
        }

        let last = await forward()
        if (method !== 'POST' || !enabled || !segmentsDir) return { ...last, downloaded }

        for (let attempt = 0; attempt < MAX_RETRIES_PER_REQUEST; attempt++) {
            const missing = tileFromError(last.text)
            if (!missing || downloaded.includes(missing)) break
            const outcome = await ensureTile(missing)
            if (outcome !== 'ok') {
                if (outcome === 'disk-full') {
                    return {
                        status: 507,
                        contentType: 'text/plain; charset=utf-8',
                        text: `disk full while loading ${missing}.rd5`,
                        downloaded,
                    }
                }
                break
            }
            downloaded.push(missing)
            last = await forward()
        }
        return { ...last, downloaded }
    }

    return { ensureTile, listTiles, proxyBrouter }
}
