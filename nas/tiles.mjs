import { randomUUID } from 'node:crypto'
import { chmod, link, lstat, mkdir, open, readdir, rename, rmdir, stat, statfs, unlink } from 'node:fs/promises'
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

const PART = /^[EW]\d{1,3}_[NS]\d{1,2}\.rd5\.part\.(?:\d+\.\d+|[a-f0-9]{32})$/
const MAX_AGE = 24 * 3600 * 1000

async function cleanup(dir) {
    for (const name of await readdir(dir)) {
        if (!PART.test(name)) continue
        const file = join(dir, name)
        const info = await lstat(file).catch(() => null)
        // Older versions encoded the creation time in the final component.
        const created = name.match(/\.part\.\d+\.(\d+)$/)?.[1]
        if (info?.isFile() && Date.now() - Number(created ?? info.mtimeMs) > MAX_AGE) await unlink(file).catch(() => {})
    }
}

// Also detect cached or mislabelled error pages. This is a sanity check, not an RD5 decoder.
async function usable(path, min, max) {
    const info = await lstat(path)
    if (!info.isFile()) throw new Error('Expected a regular tile')
    // The download cap must never authorize replacing a larger, manually installed map.
    if (info.size > max) throw new Error('Tile exceeds configured download limit')
    if (info.size < min) return false
    const handle = await open(path, 'r')
    try {
        const prefix = Buffer.alloc(512)
        const { bytesRead } = await handle.read(prefix)
        return !/^\s*(?:<!doctype\s+html|<html\b|<head\b|<body\b)/i.test(prefix.toString('utf8', 0, bytesRead))
    } finally {
        await handle.close()
    }
}

// Startup and on-demand repairs share the same sidecar. A token distinguishes a
// restarted container (often PID 1 again) from a repair still running in this process.
const activeRepairs = new Set()

async function reclaimRepair(lock) {
    const info = await lstat(lock)
    if (!info.isDirectory()) return
    const entries = await readdir(lock)
    if (!entries.length) {
        // Older versions used an empty directory. Allow time for owner creation.
        if (Date.now() - info.mtimeMs > MAX_AGE) await rmdir(lock)
        return
    }
    const token = entries[0]
    const match = /^owner-(\d+)-[a-f0-9]{32}$/.exec(token)
    if (entries.length !== 1 || !match || activeRepairs.has(token)) return
    const pid = Number(match[1])
    if (pid !== process.pid) {
        try {
            process.kill(pid, 0)
            return
        } catch (e) {
            if (e.code !== 'ESRCH') return
        }
    }
    // Never recursively delete a lock. A new owner cannot reuse the stale token.
    await rmdir(join(lock, token))
    await rmdir(lock)
}

async function repair(part, target, min, max) {
    const lock = target + '.repair'
    const token = 'owner-' + process.pid + '-' + randomUUID().replaceAll('-', '')
    const owner = join(lock, token)
    try {
        await mkdir(lock)
    } catch (e) {
        if (e.code !== 'EEXIST') throw e
        await reclaimRepair(lock)
        await mkdir(lock)
    }
    activeRepairs.add(token)
    try {
        await mkdir(owner)
        try {
            if ((await readdir(lock)).length !== 1) throw new Error('Concurrent tile repair')
            if (!(await usable(target, min, max))) await rename(part, target)
        } finally {
            await rmdir(owner)
        }
    } finally {
        activeRepairs.delete(token)
        await rmdir(lock)
    }
}

// A concurrent winner owns the final name. Only repair an invalid existing file
// under an exclusive directory lock, after checking it again. Never move a good tile aside.
async function publish(part, target, min, max) {
    try {
        await link(part, target)
        return
    } catch (err) {
        if (err.code !== 'EEXIST') throw err
    }
    if (await usable(target, min, max)) return
    await repair(part, target, min, max)
}

/**
 * Startup and on-demand BRouter .rd5 tile manager:
 * - Deduplicates concurrent downloads for the same tile
 * - Streams directly to disk (.part -> atomic publication) with low RAM footprint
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

    if (segmentsDir) cleanup(segmentsDir).catch(() => {})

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

    const download = async tile => {
        if (!segmentsDir || !isValidTile(tile)) return 'error'
        const cachedMiss = notFound.get(tile)
        if (cachedMiss && Date.now() - cachedMiss < NEGATIVE_TTL_MS) return 'not-found'

        const target = join(segmentsDir, `${tile}.rd5`)
        try {
            if (await usable(target, minTileBytes, maxTileBytes)) return 'ok'
        } catch (err) {
            if (err.code !== 'ENOENT') return 'error'
        }

        const existing = inFlight.get(tile)
        if (existing) return existing

        const job = (async () => {
            const part = join(segmentsDir, `${tile}.rd5.part.${randomUUID().replaceAll('-', '')}`)
            let owned = false
            try {
                if (!(await hasSpace())) return 'disk-full'
                await mkdir(segmentsDir, { recursive: true })
                const url = `${tileBaseUrl.replace(/\/$/, '')}/${tile}.rd5`
                const res = await fetchImpl(url, {
                    signal: AbortSignal.timeout(90_000),
                    headers: { 'accept-encoding': 'identity' },
                })
                const ct = (res.headers.get('content-type') ?? '').trim().toLowerCase()
                const length = res.headers.get('content-length')
                const declared = length === null ? null : Number(length)
                if (res.status === 404) rememberMiss(tile)
                const invalidLength = declared !== null && (
                    !Number.isSafeInteger(declared) || declared < minTileBytes || declared > maxTileBytes
                )
                if (res.status !== 200 || !res.body || ct.startsWith('text/') || ct.startsWith('application/json') || invalidLength) {
                    await res.body?.cancel().catch(() => {})
                    return res.status === 404 ? 'not-found' : 'error'
                }

                let bytes = 0
                const limiter = new Transform({
                    transform(chunk, _enc, cb) {
                        bytes += chunk.length
                        if (bytes > maxTileBytes) cb(new Error('Tile exceeds maximum allowed size'))
                        else cb(null, chunk)
                    },
                })
                const handle = await open(part, 'wx')
                owned = true
                try {
                    await pipeline(Readable.fromWeb(res.body), limiter, handle.createWriteStream())
                } finally {
                    await handle.close()
                }
                if ((declared !== null && bytes !== declared) || !(await usable(part, minTileBytes, maxTileBytes))) {
                    return 'error'
                }
                await chmod(part, 0o644)
                await publish(part, target, minTileBytes, maxTileBytes)
                return 'ok'
            } catch (e) {
                console.error(`[tiles] failed ${tile}.rd5:`, e?.message ?? e)
                return 'error'
            } finally {
                if (owned) await unlink(part).catch(() => {})
                inFlight.delete(tile)
            }
        })()

        inFlight.set(tile, job)
        return job
    }

    const ensureTile = tile => enabled ? download(tile) : Promise.resolve('error')

    // Explicit startup tiles remain independent of AUTO_DOWNLOAD_TILES.
    const preload = async names => {
        for (const tile of new Set(names.split(/\s+/).filter(Boolean))) {
            if (!isValidTile(tile)) continue
            const result = await download(tile)
            if (result !== 'ok') console.warn(`[tiles] startup ${tile}: ${result}`)
        }
    }

    const listTiles = async () => {
        if (!segmentsDir) return { enabled: false, tiles: [], downloading: [], totalBytes: 0 }
        try {
            const entries = await readdir(segmentsDir)
            const rd5 = entries.filter(f => f.endsWith('.rd5')).sort()
            const tiles = []
            let totalBytes = 0
            for (const f of rd5) {
                const path = join(segmentsDir, f)
                if (!isValidTile(f.slice(0, -4)) || !(await usable(path, minTileBytes, maxTileBytes).catch(() => false))) continue
                const s = await stat(path).catch(() => null)
                if (s) {
                    tiles.push(f.slice(0, -4))
                    totalBytes += s.size
                }
            }
            return {
                enabled,
                tiles,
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

    return { ensureTile, preload, listTiles, proxyBrouter }
}
