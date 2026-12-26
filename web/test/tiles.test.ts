import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain ESM server module in nas/
import { createSyncServer } from '../../nas/sync.mjs'
// @ts-expect-error plain ESM module in nas/
import { createTileManager, isValidTile, tileFromError } from '../../nas/tiles.mjs'

const listen = (server: ReturnType<typeof createServer>) =>
    new Promise<number>(resolve => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)))

describe('on-demand BRouter .rd5 tile pipeline', () => {
    it('validates tile names strictly and rejects path traversal', () => {
        expect(isValidTile('E15_N45')).toBe(true)
        expect(isValidTile('W120_S35')).toBe(true)
        expect(isValidTile('../etc/passwd')).toBe(false)
        expect(isValidTile('E15_N45.rd5')).toBe(false)
        expect(tileFromError('datafile E15_N40.rd5 not found\n')).toBe('E15_N40')
        expect(tileFromError('datafile ../secret.rd5 not found')).toBeNull()
    })

    it('downloads missing tiles on demand, deduplicates concurrent requests, handles multi-tile routes & caches ocean 404s', async () => {
        const root = mkdtempSync(join(tmpdir(), 'biketour-tiles-'))
        const dataDir = join(root, 'data')
        const segmentsDir = join(root, 'segments')

        // Track upstream tile server downloads
        const downloads: Record<string, number> = {}
        const tileCdn = createServer(async (req, res) => {
            const name = (req.url ?? '').slice(1)
            downloads[name] = (downloads[name] ?? 0) + 1
            if (name === 'W40_N30.rd5') {
                res.writeHead(404)
                res.end('Not found')
                return
            }
            // small delay so concurrent requests coalesce onto the same download promise
            await new Promise(r => setTimeout(r, 35))
            res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
            res.end(`fake-rd5-bytes-for-${name}`.padEnd(2048, '.'))
        })

        // Mock BRouter server that requires specific tiles on disk depending on request body
        const mockBrouter = createServer(async (req, res) => {
            const chunks: Buffer[] = []
            for await (const c of req) chunks.push(c as Buffer)
            const body = Buffer.concat(chunks).toString('utf8')
            const required = body.includes('ocean')
                ? ['W40_N30']
                : body.includes('cross')
                  ? ['E15_N40', 'E20_N40']
                  : ['E15_N40']
            for (const tile of required) {
                if (!existsSync(join(segmentsDir, `${tile}.rd5`))) {
                    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
                    res.end(`datafile ${tile}.rd5 not found\n`)
                    return
                }
            }
            res.writeHead(200, { 'Content-Type': 'application/vnd.geo+json' })
            res.end(
                JSON.stringify({
                    features: [{ properties: { 'track-length': '1200' }, geometry: { coordinates: [] } }],
                }),
            )
        })

        const cdnPort = await listen(tileCdn)
        const brouterPort = await listen(mockBrouter)
        const proxy = createSyncServer({
            dataDir,
            segmentsDir,
            brouterUpstream: `http://127.0.0.1:${brouterPort}`,
            tileBaseUrl: `http://127.0.0.1:${cdnPort}`,
            autoDownloadTiles: true,
        })
        const proxyPort = await listen(proxy)
        const base = `http://127.0.0.1:${proxyPort}`

        try {
            // 1. Fire 6 concurrent requests needing E15_N40 -> only ONE upstream download!
            const burst = await Promise.all(
                Array.from({ length: 6 }, () =>
                    fetch(`${base}/brouter`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: 'lonlats=16,42|16.1,42.1',
                    }),
                ),
            )
            expect(burst.every(r => r.status === 200)).toBe(true)
            expect(downloads['E15_N40.rd5']).toBe(1)
            expect(readFileSync(join(segmentsDir, 'E15_N40.rd5'), 'utf8')).toMatch(/^fake-rd5-bytes-for-E15_N40\.rd5/)
            expect(burst.some(r => r.headers.get('x-downloaded-tiles') === 'E15_N40')).toBe(true)

            // 2. Cross-border route needing E15_N40 (already cached) + E20_N40 (missing) -> downloads E20_N40 and succeeds
            const cross = await fetch(`${base}/brouter`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: 'cross=1',
            })
            expect(cross.status).toBe(200)
            expect(cross.headers.get('x-downloaded-tiles')).toBe('E20_N40')
            expect(downloads['E20_N40.rd5']).toBe(1)

            // 3. Ocean tile (404) -> returns BRouter's 400 and caches negative result so 2nd request doesn't hit CDN
            const ocean1 = await fetch(`${base}/brouter`, { method: 'POST', body: 'ocean=1' })
            expect(ocean1.status).toBe(400)
            const ocean2 = await fetch(`${base}/brouter`, { method: 'POST', body: 'ocean=1' })
            expect(ocean2.status).toBe(400)
            expect(downloads['W40_N30.rd5']).toBe(1)

            // 4. GET /api/tiles lists installed tiles and byte totals
            const info = (await (await fetch(`${base}/api/tiles`)).json()) as { tiles: string[]; totalBytes: number }
            expect(info.tiles).toEqual(['E15_N40', 'E20_N40'])
            expect(info.totalBytes).toBeGreaterThan(20)
        } finally {
            proxy.close()
            mockBrouter.close()
            tileCdn.close()
            rmSync(root, { recursive: true, force: true })
        }
    })

    it('rejects HTML error pages, oversized streams, and cleans up orphaned .part files', async () => {
        const root = mkdtempSync(join(tmpdir(), 'biketour-tiles-sec-'))
        const orphan = join(root, 'E10_N45.rd5.part.999.123')
        writeFileSync(orphan, 'stale')

        const badCdn = createServer((req, res) => {
            if (req.url === '/E10_N45.rd5') {
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
                res.end('<html>Maintenance</html>'.repeat(200))
                return
            }
            res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
            res.end(Buffer.alloc(4096, 1))
        })
        const port = await listen(badCdn)
        try {
            const mgr = createTileManager({
                segmentsDir: root,
                tileBaseUrl: `http://127.0.0.1:${port}`,
                enabled: true,
                maxTileBytes: 2048,
                minTileBytes: 1024,
            })
            // Give startup orphan cleanup a tick
            await new Promise(r => setTimeout(r, 30))
            expect(existsSync(orphan)).toBe(false)

            // HTML 200 error page must be rejected and not written to disk
            expect(await mgr.ensureTile('E10_N45')).toBe('error')
            expect(existsSync(join(root, 'E10_N45.rd5'))).toBe(false)

            // Stream exceeding maxTileBytes must abort and leave no corrupt .rd5 file
            expect(await mgr.ensureTile('E15_N45')).toBe('error')
            expect(existsSync(join(root, 'E15_N45.rd5'))).toBe(false)
        } finally {
            badCdn.close()
            rmSync(root, { recursive: true, force: true })
        }
    })
})
