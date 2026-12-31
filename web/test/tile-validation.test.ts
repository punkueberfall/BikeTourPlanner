import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain ESM server module
import { createTileManager } from '../../nas/tiles.mjs'
// @ts-expect-error plain ESM server module
import { createSyncServer } from '../../nas/sync.mjs'

const tile = 'E15_N45'
const file = tile + '.rd5'
const valid = Buffer.alloc(1536, 42)
let dir: string
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tile-validation-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function manager(fetchImpl: () => Promise<Response>, enabled = true) {
    return createTileManager({
        segmentsDir: dir,
        minFreeMb: 0,
        minTileBytes: 1024,
        maxTileBytes: 2048,
        fetchImpl,
        enabled,
    })
}

function interrupted() {
    let sent = false
    return new Response(
        new ReadableStream({
            pull(c) {
                if (sent) return c.error(new Error('interrupted'))
                c.enqueue(valid)
                sent = true
            },
        }),
    )
}

for (const mode of ['startup', 'on-demand']) {
    describe(mode, () => {
        async function run(make: () => Response) {
            const fetchImpl = vi.fn(async () => make())
            const m = manager(fetchImpl)
            if (mode === 'startup') await m.preload(tile)
            else await m.ensureTile(tile)
            expect(fetchImpl).toHaveBeenCalled()
        }

        const failures: [string, () => Response][] = [
            ['HTML 200', () => new Response(valid, { headers: { 'Content-Type': 'Text/Html; charset=utf-8' } })],
            [
                'mislabelled HTML',
                () =>
                    new Response(' <!doctype html>'.padEnd(1500), {
                        headers: { 'Content-Type': 'application/octet-stream' },
                    }),
            ],
            ['too short', () => new Response(Buffer.alloc(1023))],
            ['shorter than declared', () => new Response(valid, { headers: { 'Content-Length': '1800' } })],
            ['partial HTTP response', () => new Response(valid, { status: 206 })],
            ['oversized body', () => new Response(Buffer.alloc(2049))],
            ['oversized declaration', () => new Response(valid, { headers: { 'Content-Length': '3000' } })],
            ['stream interruption', interrupted],
        ]
        it.each(failures)('rejects %s without leaving partial data', async (_, make) => {
            await run(make)
            expect(readdirSync(dir)).toEqual([])
        })
        it('publishes the complete binary and repairs a truncated cache entry', async () => {
            writeFileSync(join(dir, file), 'short')
            await run(() => new Response(valid))
            expect(readFileSync(join(dir, file))).toEqual(valid)
            expect(readdirSync(dir)).toEqual([file])
        })
        it('keeps an existing good tile', async () => {
            writeFileSync(join(dir, file), valid)
            const fetchImpl = vi.fn(async () => new Response(Buffer.alloc(1200)))
            const m = manager(fetchImpl)
            if (mode === 'startup') await m.preload(tile)
            else await m.ensureTile(tile)
            expect(fetchImpl).not.toHaveBeenCalled()
            expect(readFileSync(join(dir, file))).toEqual(valid)
        })
    })
}

it('keeps an on-demand winner and old backups when two preloaders finish later', async () => {
    const backups = ['.boot.abc123.old', '.boot.backup-copy', '.part.backup', '.part.123.123.old']
    for (const suffix of backups) {
        const path = join(dir, file + suffix)
        writeFileSync(path, 'keep')
        utimesSync(path, 1, 1)
    }
    const ready = deferred()
    const release = deferred()
    let started = 0
    const slow = async () => {
        if (++started === 2) ready.resolve()
        await release.promise
        return new Response(Buffer.alloc(1400, 99))
    }
    const pending = [manager(slow).preload(tile), manager(slow).preload(tile)]
    await ready.promise
    try {
        expect(await manager(async () => new Response(valid)).ensureTile(tile)).toBe('ok')
    } finally {
        release.resolve()
        await Promise.all(pending)
    }
    expect(readFileSync(join(dir, file))).toEqual(valid)
    for (const suffix of backups) expect(readFileSync(join(dir, file + suffix), 'utf8')).toBe('keep')
    expect(readdirSync(dir)).toHaveLength(1 + backups.length)
})

it('preloads configured tiles on server startup even with automatic downloads off', async () => {
    const fetchImpl = vi.fn(async () => new Response(valid))
    const server = createSyncServer({
        segmentsDir: dir,
        autoDownloadTiles: false,
        startupTiles: ' ../bad E15_N45 E15_N45 ',
        fetchImpl,
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
        await vi.waitFor(() => expect(readFileSync(join(dir, file))).toEqual(valid))
        expect(fetchImpl).toHaveBeenCalledTimes(1)
    } finally {
        server.close()
    }
})

function deferred() {
    let resolve!: () => void
    const promise = new Promise<void>(done => {
        resolve = done
    })
    return { resolve, promise }
}

it('never overwrites a manually installed tile larger than the download cap', async () => {
    const original = Buffer.alloc(4096, 17)
    writeFileSync(join(dir, file), original)
    const fetchImpl = vi.fn(async () => new Response(valid))
    const m = manager(fetchImpl)
    await m.preload(tile)
    await m.ensureTile(tile)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(readFileSync(join(dir, file))).toEqual(original)
})

it('shares an active startup transfer with a route request', async () => {
    const ready = deferred()
    const release = deferred()
    const fetchImpl = vi.fn(async () => {
        ready.resolve()
        await release.promise
        return new Response(valid)
    })
    const m = manager(fetchImpl)
    const start = m.preload(tile)
    await ready.promise
    const route = m.ensureTile(tile)
    release.resolve()
    await start
    expect(await route).toBe('ok')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(readFileSync(join(dir, file))).toEqual(valid)
})

it.each(['legacy', 'restarted', 'fresh', 'other-owner'])(
    'checks %s repair ownership and hides invalid maps',
    async kind => {
        const path = join(dir, file)
        writeFileSync(path, 'x')
        const lock = path + '.repair'
        mkdirSync(lock)
        if (kind === 'legacy') utimesSync(lock, new Date(0), new Date(0))
        if (kind === 'restarted' || kind === 'other-owner') {
            const pid = kind === 'restarted' ? process.pid : process.ppid
            mkdirSync(join(lock, 'owner-' + pid + '-' + 'a'.repeat(32)))
        }
        const m = manager(async () => new Response(valid))
        expect(await m.listTiles()).toMatchObject({ tiles: [], totalBytes: 0 })
        if (kind === 'fresh' || kind === 'other-owner') {
            expect(await m.ensureTile(tile)).toBe('error')
            expect(readFileSync(path, 'utf8')).toBe('x')
            expect(readdirSync(dir)).toContain(file + '.repair')
        } else {
            expect(await m.ensureTile(tile)).toBe('ok')
            expect(readFileSync(path)).toEqual(valid)
            expect(readdirSync(dir)).toEqual([file])
            expect(await m.listTiles()).toMatchObject({ tiles: [tile], totalBytes: valid.length })
        }
    },
)
