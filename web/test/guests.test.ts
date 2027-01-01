import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain ESM server module in nas/
import { createSyncServer } from '../../nas/sync.mjs'

const guestOrigin = 'https://demo.example.org'
const guestAdminKey = 'x'.repeat(48)
const admin = { authorization: 'Bearer ' + guestAdminKey }
const servers: Server[] = []
const dirs: string[] = []
async function listen(server: Server) {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    servers.push(server)
    return (server.address() as AddressInfo).port
}
function call(port: number, path: string, data?: unknown, headers: Record<string, string> = {}) {
    return new Promise<{ code: number; body: string; cookie: string }>((resolve, reject) => {
        const req = request(
            {
                hostname: '127.0.0.1',
                port,
                path,
                method: data === undefined ? 'GET' : 'POST',
                headers: { host: 'demo.example.org', 'Content-Type': 'application/json', ...headers },
            },
            res => {
                let body = ''
                res.on('data', chunk => {
                    body += chunk
                })
                res.on('end', () =>
                    resolve({ code: res.statusCode!, body, cookie: res.headers['set-cookie']?.[0] ?? '' }),
                )
            },
        )
        req.on('error', reject)
        req.end(JSON.stringify(data))
    })
}
async function setup(dir?: string) {
    const dataDir = dir ?? mkdtempSync(join(tmpdir(), 'biketour-guests-'))
    dirs.push(dataDir)
    const fetchImpl = vi.fn(async () => new Response('route'))
    const server = createSyncServer({
        dataDir,
        guestAdminKey,
        guestOrigin,
        token: 'private',
        brouterUpstream: 'http://routing:17777',
        fetchImpl,
    })
    const port = await listen(server)
    const guest = await listen(server.guestServer)
    const manage = (data: unknown) => call(port, '/api/invites', data, admin)
    const create = async () => {
        const result = await manage({ action: 'create', days: 30, label: 'Club' })
        expect(result.code).toBe(200)
        const { links, url } = JSON.parse(result.body)
        expect(url).toMatch(/^https:\/\/demo\.example\.org\/#invite=[\w-]{43}$/)
        return { key: url.split('=')[1], id: links[0].id, expires: links[0].expires }
    }
    const redeem = (key: string) => call(guest, '/api/guest/session', { key }, { origin: guestOrigin })
    return { guest, port, manage, create, redeem, dataDir, fetchImpl }
}
afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))))
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
describe('guest invitations', () => {
    it('defaults to off and refuses partial or insecure configuration', async () => {
        const server = createSyncServer()
        expect(server.guestServer).toBeUndefined()
        expect((await call(await listen(server), '/api/invites', { action: 'list' }, admin)).code).toBe(404)
        expect(() => createSyncServer({ guestOrigin })).toThrow()
        expect(() => createSyncServer({ guestAdminKey })).toThrow()
        expect(() => createSyncServer({ guestAdminKey, guestOrigin: 'http://demo.example.org' })).toThrow()
    })
    it('requires the separate admin key and validates dates and origins', async () => {
        const { port, guest, manage, create, redeem } = await setup()
        for (const headers of [{ authorization: '' }, { authorization: 'Bearer private' }])
            expect((await call(port, '/api/invites', { action: 'list' }, headers)).code).toBe(403)
        for (const days of [0, 1.5, 366, '30'])
            expect((await manage({ action: 'create', label: '', days })).code).toBe(400)
        const { key } = await create()
        expect((await call(guest, '/api/guest/session', { key }, { origin: 'https://other.example.org' })).code).toBe(
            403,
        )
        expect((await call(guest, '/api/guest/session', { key }, { host: 'private.example.org' })).code).toBe(403)
        expect((await redeem('x'.repeat(43))).code).toBe(403)
    })
    it('allows reuse and extension across restarts without storing the link or session in the registry', async () => {
        const { create, redeem, manage, guest, dataDir } = await setup()
        const { key, id, expires } = await create()
        const first = await redeem(key)
        expect(first.cookie).toContain('HttpOnly; Secure; SameSite=Lax')
        const cookie = first.cookie.split(';')[0]
        expect(cookie).not.toContain(key)
        const stored = readFileSync(join(dataDir, 'guest-links.json'), 'utf8')
        expect(stored).not.toContain(key)
        expect(stored).not.toContain(cookie.split('=')[1])
        expect((await redeem(key)).code).toBe(200)
        const list = await manage({ action: 'list' })
        expect(list.body).not.toContain(key)
        expect(list.body).not.toContain('verifier')
        expect(JSON.parse(list.body).links[0].lastUsed).toBeGreaterThan(0)
        const extended = await manage({ action: 'extend', days: 30, id })
        expect(JSON.parse(extended.body).links[0].expires).toBe(expires + 30 * 86400000)
        expect((await call(guest, '/api/guest/session', undefined, { cookie })).code).toBe(200)
        const restarted = await setup(dataDir)
        expect((await restarted.redeem(key)).code).toBe(200)
        await restarted.manage({ action: 'revoke', id })
        expect((await restarted.redeem(key)).code).toBe(403)
        expect((await call(restarted.guest, '/brouter', {}, { cookie })).code).toBe(403)
    })
    it('checks expiry on existing sessions and keeps invitations independent', async () => {
        const { create, manage, redeem, guest } = await setup()
        const first = await create()
        const second = await create()
        const cookie = (await redeem(first.key)).cookie.split(';')[0]
        await manage({ action: 'extend', days: 1, id: second.id })
        vi.spyOn(Date, 'now').mockReturnValue(first.expires)
        expect((await redeem(first.key)).code).toBe(403)
        expect((await call(guest, '/api/guest/session', undefined, { cookie })).code).toBe(403)
        expect((await redeem(second.key)).code).toBe(200)
    })
    it('never sends guests to tour storage, admin or tile downloads', async () => {
        const { guest, create, redeem, fetchImpl } = await setup()
        expect((await call(guest, '/brouter', {})).code).toBe(403)
        const cookie = (await redeem((await create()).key)).cookie.split(';')[0]
        for (const path of ['/api/tours', '/api/tours/sync', '/api/tiles', '/api/invites']) {
            for (const data of [undefined, {}])
                expect((await call(guest, path, data, { cookie, ...admin })).code).toBe(404)
        }
        expect(fetchImpl).not.toHaveBeenCalled()
        expect((await call(guest, '/brouter', {}, { cookie })).body).toBe('route')
        expect(fetchImpl).toHaveBeenCalledOnce()
        expect(fetchImpl).toHaveBeenCalledWith(
            'http://routing:17777/brouter',
            expect.objectContaining({
                method: 'POST',
                headers: { 'content-type': 'application/x-www-form-urlencoded' },
            }),
        )
    })
    it('accepts multiple comma-separated HTTPS guest origins while enforcing same-host origin matching', async () => {
        const dataDir = mkdtempSync(join(tmpdir(), 'biketour-guests-multi-'))
        dirs.push(dataDir)
        expect(() =>
            createSyncServer({
                dataDir,
                guestAdminKey,
                guestOrigin: 'https://tour.example.org,http://demo.example.org',
            }),
        ).toThrow()
        const server = createSyncServer({
            dataDir,
            guestAdminKey,
            guestOrigin: 'https://tour.example.org, https://demo.example.org',
            token: 'private',
            brouterUpstream: 'http://routing:17777',
            fetchImpl: vi.fn(async () => new Response('route')),
        })
        const port = await listen(server)
        const guest = await listen(server.guestServer)
        const created = await call(port, '/api/invites', { action: 'create', days: 30, label: 'Multi' }, admin)
        expect(created.code).toBe(200)
        const { url, links } = JSON.parse(created.body)
        expect(url).toMatch(/^https:\/\/tour\.example\.org\/#invite=[\w-]{43}$/)
        const key = url.split('=')[1]

        const primaryRedeem = await call(
            guest,
            '/api/guest/session',
            { key },
            { host: 'tour.example.org', origin: 'https://tour.example.org' },
        )
        expect(primaryRedeem.code).toBe(200)

        const secondaryRedeem = await call(
            guest,
            '/api/guest/session',
            { key },
            { host: 'demo.example.org', origin: 'https://demo.example.org' },
        )
        expect(secondaryRedeem.code).toBe(200)

        const mismatched = await call(
            guest,
            '/api/guest/session',
            { key },
            { host: 'tour.example.org', origin: 'https://demo.example.org' },
        )
        expect(mismatched.code).toBe(403)

        const routeOk = await call(
            guest,
            '/brouter',
            {},
            {
                host: 'demo.example.org',
                origin: 'https://demo.example.org',
                cookie: secondaryRedeem.cookie.split(';')[0],
            },
        )
        expect(routeOk.code).toBe(200)

        await call(port, '/api/invites', { action: 'revoke', id: links[0].id }, admin)
        expect(
            (
                await call(
                    guest,
                    '/api/guest/session',
                    { key },
                    { host: 'demo.example.org', origin: 'https://demo.example.org' },
                )
            ).code,
        ).toBe(403)
    })
})
