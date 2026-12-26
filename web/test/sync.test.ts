import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain ESM server module in nas/
import { createSyncServer, mergePayloads, validatePayload } from '../../nas/sync.mjs'
import { editTour } from '../src/lib/store'
import { mergeSync, parseSyncPayload, syncWithServer, type SyncPayload } from '../src/lib/sync'
import { route, tour } from './helpers'

afterEach(() => vi.unstubAllGlobals())

describe('mergeSync (client deterministic merge)', () => {
    it('merges ride dates and placeNames across devices while respecting newer edits', () => {
        const local: SyncPayload = {
            version: 1,
            tours: [
                tour({
                    id: 't1',
                    name: 'Alt',
                    updatedAt: '2026-06-01T10:00:00.000Z',
                    rides: ['2026-06-01'],
                    route: route({ placeNames: { '15.0,47.0': 'Schöckl' } }),
                }),
            ],
            deleted: {},
        }
        const remote: SyncPayload = {
            version: 1,
            tours: [
                tour({
                    id: 't1',
                    name: 'Neu',
                    updatedAt: '2026-06-02T10:00:00.000Z',
                    rides: ['2026-06-02'],
                    route: route({ placeNames: { '15.1,47.0': 'Rechberg' } }),
                }),
            ],
            deleted: {},
        }
        const merged = mergeSync(local, remote)
        expect(merged.tours).toHaveLength(1)
        expect(merged.tours[0].name).toBe('Neu')
        expect(merged.tours[0].rides).toEqual(['2026-06-01', '2026-06-02'])
        expect(merged.tours[0].route.placeNames).toEqual({ '15.0,47.0': 'Schöckl', '15.1,47.0': 'Rechberg' })
    })

    it('honors newer tombstones and allows restoring with a fresher updatedAt', () => {
        const deletedRemote: SyncPayload = {
            version: 1,
            tours: [],
            deleted: { a: '2026-06-05T10:00:00.000Z' },
        }
        const oldLocal: SyncPayload = {
            version: 1,
            tours: [tour({ id: 'a', updatedAt: '2026-06-01T10:00:00.000Z' })],
            deleted: {},
        }
        expect(mergeSync(oldLocal, deletedRemote).tours).toEqual([])

        const restoredLocal: SyncPayload = {
            version: 1,
            tours: [tour({ id: 'a', updatedAt: '2026-06-06T10:00:00.000Z' })],
            deleted: {},
        }
        expect(mergeSync(restoredLocal, deletedRemote).tours.map(t => t.id)).toEqual(['a'])
    })

    it('treats 404 as unavailable so local installs without sync stay quiet', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404, type: 'basic' }))
        expect(await syncWithServer({ version: 1, tours: [], deleted: {} })).toEqual({ status: 'unavailable' })
    })

    it('keeps client parseSyncPayload/mergeSync in strict contract parity with nas/sync.mjs', () => {
        const now = new Date().toISOString()
        const badRider = { version: 1, tours: [], deleted: {}, rider: { ftp: 999, weight: 75, updatedAt: now } }
        expect(parseSyncPayload(badRider)).toBeNull()
        expect(validatePayload(badRider)).toBeNull()

        const badProto = JSON.parse('{"version":1,"tours":[],"deleted":{"__proto__":"2026-12-26T10:00:00Z"}}')
        expect(parseSyncPayload(badProto)).toBeNull()
        expect(validatePayload(badProto)).toBeNull()

        const a: SyncPayload = {
            version: 1,
            tours: [tour({ id: 'x', name: 'A', updatedAt: '2026-12-20T10:00:00.000Z', rides: ['2026-12-20'] })],
            deleted: {},
            rider: { ftp: 210, weight: 75, updatedAt: '2026-12-20T10:00:00.000Z' },
        }
        const b: SyncPayload = {
            version: 1,
            tours: [tour({ id: 'x', name: 'B', updatedAt: '2026-12-21T10:00:00.000Z', rides: ['2026-12-21'] })],
            deleted: {},
            rider: { ftp: 225, weight: 74, updatedAt: '2026-12-21T10:00:00.000Z' },
        }
        const clientMerged = mergeSync(a, b)
        const serverMerged = mergePayloads(a, b) as SyncPayload
        expect(clientMerged.tours.map(t => [t.id, t.name, t.rides])).toEqual(
            serverMerged.tours.map(t => [t.id, t.name, t.rides]),
        )
        expect(clientMerged.rider).toEqual(serverMerged.rider)
    })
})

describe('removed rides', () => {
    const at = (hour: number) => `2026-12-20T${hour}:00:00.000Z`
    const payload = (t: ReturnType<typeof tour>): SyncPayload => ({ version: 1, tours: [t], deleted: {} })
    const both = (a: ReturnType<typeof tour>, b: ReturnType<typeof tour>) => {
        const results = [
            mergeSync(payload(a), payload(b)),
            mergeSync(payload(b), payload(a)),
            mergePayloads(payload(a), payload(b)) as SyncPayload,
            mergePayloads(payload(b), payload(a)) as SyncPayload,
        ].map(m => m.tours[0].rides)
        for (const r of results) expect(r).toEqual(results[0])
        return results[0]
    }
    const base = tour({ rides: ['2026-12-01', '2026-12-05'] })
    const removed = editTour(base, { ...base, rides: ['2026-12-05'] }, at(10))

    it('stay removed, on every side and in every order', () => {
        expect(removed.rideChanges).toEqual({ '2026-12-01': at(10) })
        expect(both(base, removed)).toEqual(['2026-12-05'])
        expect(validatePayload(payload(removed))).toBeTruthy()
        expect(parseSyncPayload(payload(removed))).toBeTruthy()
    })
    it('do not take along a ride added elsewhere, even by a newer version', () => {
        const added = editTour(base, { ...base, rides: [...base.rides, '2026-12-19'] }, at(12))
        expect(both(removed, added)).toEqual(['2026-12-05', '2026-12-19'])
    })
    it('come back when they are added again', () => {
        const again = editTour(removed, { ...removed, rides: base.rides }, at(11))
        expect(both(removed, again)).toEqual(base.rides)
    })
    it('keeps two rides on one day', () => {
        const twice = editTour(base, { ...base, rides: ['2026-12-01', '2026-12-01', '2026-12-05'] }, at(10))
        expect(both(base, twice)).toEqual(twice.rides)
    })
    it('rejects broken change records', () => {
        const bad = payload(tour({ rideChanges: { x: 'y' } }))
        expect([parseSyncPayload(bad), validatePayload(bad)]).toEqual([null, null])
    })
})

describe('nas/sync.mjs HTTP sidecar', () => {
    const listen = async (options: object) => {
        const dir = mkdtempSync(join(tmpdir(), 'biketour-'))
        const server = createSyncServer({ dataDir: dir, token: '', cfTeamDomain: '', cfAud: '', ...options })
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
        const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/tours`
        const close = () => {
            server.close()
            rmSync(dir, { recursive: true, force: true })
        }
        return { dir, url, close }
    }

    it('refuses the tours of another account and stores nothing', async () => {
        const { url, close } = await listen({})
        const realFetch = fetch
        const as = (email: string) =>
            vi.stubGlobal('fetch', (path: string, init: RequestInit) =>
                realFetch(url.replace('/api/tours', path), {
                    ...init,
                    headers: { ...init.headers, 'Cf-Access-Authenticated-User-Email': email },
                }),
            )
        try {
            const annas: SyncPayload = { version: 1, tours: [tour({ id: 'anna' })], deleted: {} }
            as('anna@example.com')
            expect(await syncWithServer(annas)).toMatchObject({ status: 'ok', user: 'anna@example.com' })
            expect(await syncWithServer(annas, '', 'anna@example.com')).toMatchObject({ status: 'ok' })
            as('ben@example.com')
            expect(await syncWithServer(annas, '', 'anna@example.com')).toEqual({
                status: 'other-user',
                user: 'ben@example.com',
            })
            const bens = await syncWithServer({ version: 1, tours: [], deleted: {} }, '', 'ben@example.com')
            expect(bens).toMatchObject({ status: 'ok', payload: { tours: [] } })
        } finally {
            close()
        }
    })

    it('leaves an unreadable store alone', async () => {
        const { dir, url, close } = await listen({})
        const log = vi.spyOn(console, 'error').mockImplementation(() => {})
        const file = join(dir, 'tours.json')
        const body = JSON.stringify({ version: 1, tours: [tour({ id: 'phone' })], deleted: {} })
        const sync = () => fetch(`${url}/sync`, { method: 'POST', body })
        try {
            for (const broken of ['{"version":1,"tours":[{"id', '{"version":2}']) {
                writeFileSync(file, broken)
                expect([(await fetch(url)).status, (await sync()).status]).toEqual([500, 500])
                expect(readFileSync(file, 'utf8')).toBe(broken)
                expect(readdirSync(dir)).toEqual(['tours.json'])
            }
            // works again without a restart once the file is repaired
            writeFileSync(file, JSON.stringify({ version: 1, tours: [tour({ id: 'nas' })], deleted: {} }))
            const merged = (await (await sync()).json()) as SyncPayload
            expect(merged.tours.map(t => t.id).sort()).toEqual(['nas', 'phone'])
        } finally {
            log.mockRestore()
            close()
        }
    })

    it('does not start with half of the Cloudflare Access settings', () => {
        expect(() => createSyncServer({ cfTeamDomain: 'team.cloudflareaccess.com', cfAud: '' })).toThrow(
            /CF_ACCESS_AUD/,
        )
        expect(() => createSyncServer({ cfTeamDomain: '', cfAud: 'aud' })).toThrow(/CF_ACCESS_TEAM_DOMAIN/)
    })

    it('authenticates, merges two devices, rotates backups, and preserves tombstones', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'biketour-sync-'))
        const server = createSyncServer({ dataDir: dir, token: 'secret-token' })
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
        const { port } = server.address() as AddressInfo
        const base = `http://127.0.0.1:${port}`

        const t1 = new Date(Date.now() - 3_600_000 * 3).toISOString()
        const t2 = new Date(Date.now() - 3_600_000 * 2).toISOString()
        const t3 = new Date(Date.now() - 3_600_000).toISOString()

        try {
            const health = await fetch(`${base}/api/health`)
            expect(health.status).toBe(200)

            const unauth = await fetch(`${base}/api/tours`)
            expect(unauth.status).toBe(401)

            const auth = { Authorization: 'Bearer secret-token', 'Content-Type': 'application/json' }
            // Device 1 uploads tour A
            const r1 = await fetch(`${base}/api/tours/sync`, {
                method: 'POST',
                headers: auth,
                body: JSON.stringify({
                    version: 1,
                    tours: [tour({ id: 'a', name: 'Runde A', updatedAt: t1, rides: ['2026-06-01'] })],
                    deleted: {},
                    rider: { ftp: 240, weight: 74, updatedAt: t1 },
                }),
            })
            expect(r1.status).toBe(200)

            // Device 2 uploads tour B + new ride on A
            const r2 = await fetch(`${base}/api/tours/sync`, {
                method: 'POST',
                headers: auth,
                body: JSON.stringify({
                    version: 1,
                    tours: [
                        tour({ id: 'a', name: 'Runde A', updatedAt: t1, rides: ['2026-06-02'] }),
                        tour({ id: 'b', name: 'Runde B', createdAt: t2, updatedAt: t2 }),
                    ],
                    deleted: {},
                }),
            })
            const merged2 = (await r2.json()) as SyncPayload
            expect(merged2.tours.map(t => t.id)).toEqual(['b', 'a'])
            expect(merged2.tours.find(t => t.id === 'a')!.rides).toEqual(['2026-06-01', '2026-06-02'])
            expect(merged2.rider?.ftp).toBe(240)

            // Device 1 deletes tour B
            const r3 = await fetch(`${base}/api/tours/sync`, {
                method: 'POST',
                headers: auth,
                body: JSON.stringify({
                    version: 1,
                    tours: [tour({ id: 'a', name: 'Runde A', updatedAt: t1, rides: ['2026-06-01'] })],
                    deleted: { b: t3 },
                }),
            })
            const merged3 = (await r3.json()) as SyncPayload
            expect(merged3.tours.map(t => t.id)).toEqual(['a'])
            expect(merged3.deleted.b).toBe(t3)

            // Verify rotating backup files were created
            const files = readdirSync(dir)
            expect(files).toContain('tours.json')
            expect(files).toContain('tours.json.1')

            // ETag 304 support
            const g1 = await fetch(`${base}/api/tours`, { headers: auth })
            const etag = g1.headers.get('etag')!
            expect(etag).toBeTruthy()
            const g2 = await fetch(`${base}/api/tours`, { headers: { ...auth, 'If-None-Match': etag } })
            expect(g2.status).toBe(304)
        } finally {
            server.close()
            rmSync(dir, { recursive: true, force: true })
        }
    })

    it('isolates multiple Cloudflare Access users into separate tour stores', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'biketour-multiuser-'))
        const server = createSyncServer({ dataDir: dir, primaryUser: 'stefan@example.com' })
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
        const { port } = server.address() as AddressInfo
        const base = `http://127.0.0.1:${port}`
        const now = new Date().toISOString()

        try {
            // Stefan uploads Tour A
            const rStefan = await fetch(`${base}/api/tours/sync`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Cf-Access-Authenticated-User-Email': 'Stefan@Example.com',
                },
                body: JSON.stringify({
                    version: 1,
                    tours: [tour({ id: 'stefan-1', name: 'Stefans Runde', updatedAt: now })],
                    deleted: {},
                }),
            })
            expect(rStefan.status).toBe(200)
            expect(rStefan.headers.get('x-sync-user')).toBe('stefan@example.com')

            // Kasimir uploads Tour B -> must NOT see Stefan's tour!
            const rKasimir = await fetch(`${base}/api/tours/sync`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Cf-Access-Authenticated-User-Email': 'kasimir@example.com',
                },
                body: JSON.stringify({
                    version: 1,
                    tours: [tour({ id: 'kasimir-1', name: 'Kasimirs Runde', updatedAt: now })],
                    deleted: {},
                }),
            })
            expect(rKasimir.status).toBe(200)
            expect(rKasimir.headers.get('x-sync-user')).toBe('kasimir@example.com')
            const kData = (await rKasimir.json()) as SyncPayload
            expect(kData.tours.map(t => t.id)).toEqual(['kasimir-1'])

            // Headerless LAN access shares PRIMARY_USER (Stefan), never Kasimir
            const rLan = await fetch(`${base}/api/tours`)
            const lanData = (await rLan.json()) as SyncPayload
            expect(lanData.tours.map(t => t.id)).toEqual(['stefan-1'])
        } finally {
            server.close()
            rmSync(dir, { recursive: true, force: true })
        }
    })

    it('cryptographically verifies Cloudflare Access JWTs and rejects spoofed headers or invalid payloads', async () => {
        const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
        const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'key-1', use: 'sig', alg: 'RS256' }
        const makeJwt = (payload: Record<string, unknown>, kid = 'key-1') => {
            const b64 = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString('base64url')
            const head = b64({ alg: 'RS256', typ: 'JWT', kid })
            const body = b64(payload)
            const sig = sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')
            return `${head}.${body}.${sig}`
        }

        const dir = mkdtempSync(join(tmpdir(), 'biketour-jwt-'))
        const mockFetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ keys: [jwk] }) })
        const server = createSyncServer({
            dataDir: dir,
            cfTeamDomain: 'team.cloudflareaccess.com',
            cfAud: 'aud-123',
            fetchImpl: mockFetch,
        })
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
        const { port } = server.address() as AddressInfo
        const base = `http://127.0.0.1:${port}`
        const nowSec = Math.floor(Date.now() / 1000)

        try {
            // Spoofed raw email header without JWT must be rejected
            const spoofed = await fetch(`${base}/api/tours`, {
                headers: { 'Cf-Access-Authenticated-User-Email': 'victim@example.com' },
            })
            expect(spoofed.status).toBe(401)

            // Expired JWT rejected
            const expired = makeJwt({
                aud: ['aud-123'],
                iss: 'https://team.cloudflareaccess.com',
                email: 'alice@example.com',
                exp: nowSec - 60,
            })
            expect((await fetch(`${base}/api/tours`, { headers: { 'Cf-Access-Jwt-Assertion': expired } })).status).toBe(
                401,
            )

            // Wrong audience rejected
            const wrongAud = makeJwt({
                aud: ['other-aud'],
                iss: 'https://team.cloudflareaccess.com',
                email: 'alice@example.com',
                exp: nowSec + 300,
            })
            expect(
                (await fetch(`${base}/api/tours`, { headers: { 'Cf-Access-Jwt-Assertion': wrongAud } })).status,
            ).toBe(401)

            // Valid JWT accepted and sets X-Sync-User from signed payload (ignoring spoofed raw header)
            const valid = makeJwt({
                aud: ['aud-123'],
                iss: 'https://team.cloudflareaccess.com',
                email: 'alice@example.com',
                exp: nowSec + 300,
            })
            const okRes = await fetch(`${base}/api/tours`, {
                headers: {
                    'Cf-Access-Jwt-Assertion': valid,
                    'Cf-Access-Authenticated-User-Email': 'spoofed@example.com',
                },
            })
            expect(okRes.status).toBe(200)
            expect(okRes.headers.get('x-sync-user')).toBe('alice@example.com')

            // Prototype-pollution key rejected cleanly with 400
            const protoRes = await fetch(`${base}/api/tours/sync`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': valid },
                body: '{"version":1,"tours":[],"deleted":{"__proto__":"2026-12-26T10:00:00Z"}}',
            })
            expect(protoRes.status).toBe(400)
        } finally {
            server.close()
            rmSync(dir, { recursive: true, force: true })
        }
    })
})
