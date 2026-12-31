// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    changeTours,
    loadRiderUpdatedAt,
    loadSettings,
    loadSyncUser,
    loadTourSnapshot,
    loadTours,
} from '../src/lib/store'
import * as store from '../src/lib/store'
import { usePlanner } from '../src/usePlanner'
import { useToasts } from '../src/useToasts'
import { useTours } from '../src/useTours'
import { tour } from './helpers'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let mounted = false

beforeEach(() => {
    localStorage.clear()
    root = createRoot(document.createElement('div'))
    mounted = true
})

const unmount = () => {
    if (mounted) act(() => root.unmount())
    mounted = false
}

afterEach(() => {
    unmount()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

function mount<T>(hook: () => T): { current: T } {
    const result = {} as { current: T }
    function Harness() {
        result.current = hook()
        return null
    }
    act(() => root.render(<Harness />))
    return result
}

const useApp = () => {
    const [settings, setSettings] = useState(loadSettings)
    const { toasts, notify } = useToasts()
    return { toasts, notify, ...useTours({ settings, setSettings, notify }) }
}

/** React renders only when an `act` ends, so each try needs its own. */
const until = (check: () => void) =>
    vi.waitFor(async () => {
        await act(async () => {})
        check()
    })

/** A sync server without any tours, signed in as `user`. */
function syncServer(user: string) {
    const fetch = vi.fn(
        async (_url: string, _init?: RequestInit) =>
            new Response(JSON.stringify({ version: 1, tours: [], deleted: {}, need: [] }), {
                headers: { 'X-Sync-User': user },
            }),
    )
    vi.stubGlobal('fetch', fetch)
    return fetch
}

describe('account changes', () => {
    it('shows the tours of the new account and keeps those of the old one', async () => {
        localStorage.setItem('sync-user', 'anna')
        localStorage.setItem('first-sync-user', 'anna')
        store.saveRiderUpdatedAt('2026-05-01T00:00:00.000Z')
        await changeTours(() => [tour({ id: 'annas' })])
        const fetch = syncServer('ben')

        const app = mount(useApp)
        await until(() => expect(app.current.sync.status.mode).toBe('ok'))

        expect(loadSyncUser()).toBe('ben')
        expect(app.current.tours).toEqual([])
        expect(loadRiderUpdatedAt()).toBe('')
        expect(app.current.toasts.map(t => t.text)).toEqual([expect.stringContaining('Angemeldet als ben')])
        const expected = fetch.mock.calls.map(c => (c[1]!.headers as Record<string, string>)['X-Sync-Expect'])
        expect(expected).toEqual(['anna', 'ben'])

        localStorage.setItem('sync-user', 'anna')
        expect((await loadTours()).map(t => t.id)).toEqual(['annas'])
    })
})

describe('cleanup', () => {
    it('stops syncing and clears every timer on unmount', async () => {
        const fetch = syncServer('')
        // a sync reaches fetch only later, so the listeners themselves are compared
        const listeners = (
            [
                [window, 'online'],
                [document, 'visibilitychange'],
            ] as const
        ).map(([target, type]) => ({
            type,
            added: vi.spyOn(target, 'addEventListener'),
            removed: vi.spyOn(target, 'removeEventListener'),
        }))
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
        const app = mount(useApp)
        await until(() => expect(app.current.sync.status.mode).toBe('ok'))

        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        act(() => {
            app.current.sync.schedule()
            app.current.notify('Test')
        })
        unmount()
        const calls = fetch.mock.calls.length
        window.dispatchEvent(new Event('online'))
        document.dispatchEvent(new Event('visibilitychange'))

        expect(vi.getTimerCount()).toBe(0)
        expect(fetch).toHaveBeenCalledTimes(calls)
        for (const { type, added, removed } of listeners) {
            const registered = added.mock.calls.filter(c => c[0] === type)
            expect(registered.length).toBeGreaterThan(0)
            for (const [, listener] of registered) expect(removed).toHaveBeenCalledWith(type, listener)
        }
    })
})

describe('recovery', () => {
    it('says that the tours cannot be read and does not sync them', async () => {
        // a name of its own, so that no database opened by another test is reused
        localStorage.setItem('sync-user', 'locked')
        localStorage.setItem('first-sync-user', 'someone')
        vi.spyOn(indexedDB, 'open').mockImplementation(() => {
            throw new Error('locked')
        })
        const fetch = syncServer('locked')

        const app = mount(useApp)
        await until(() => expect(app.current.tours).toEqual([]))

        expect(app.current.toasts[0].text).toContain('lassen sich nicht lesen')
        expect(fetch).not.toHaveBeenCalled()
    })

    it('routes again once the routing server answers, and stops looking on unmount', async () => {
        vi.useFakeTimers()
        let up = false
        const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
            if (!up) throw new TypeError('down')
            return new Response('', { status: 404 })
        })
        vi.stubGlobal('fetch', fetch)
        localStorage.setItem(store.privateKey('draft'), JSON.stringify({ strokes: [[[15, 47]], [[15.1, 47]]] }))

        const planner = mount(usePlanner)
        await act(() => vi.advanceTimersByTimeAsync(100))
        expect(planner.current.state.offline).toBe(true)

        up = true
        const before = fetch.mock.calls.length
        await act(() => vi.advanceTimersByTimeAsync(5100))
        // the probe and then the route request
        expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(before + 2)
        expect(planner.current.state.offline).toBe(false)

        unmount()
        expect(vi.getTimerCount()).toBe(0)
    })
})

/** An account with a database of its own, so that tests do not see each other's tours. */
function signIn(user: string) {
    localStorage.setItem('first-sync-user', 'nobody')
    localStorage.setItem('sync-user', user)
}

const loadDeletedTours = async (account?: string) => (await loadTourSnapshot(account)).deleted

function saveDeletedTours(deleted: Record<string, string>, account?: string) {
    return changeTours((tours, markers) => {
        Object.assign(markers, deleted)
        return tours
    }, account)
}

const noSyncServer = () =>
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('', { status: 404 })),
    )

function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>(r => (resolve = r))
    return { promise, resolve }
}

/** Long enough for fake-indexeddb and mocked requests to finish. */
const settle = () => act(() => new Promise<void>(r => setTimeout(r, 30)))

/** `useApp` with a spy for the notifications, which can still be read after unmounting. */
const useSpied = (notify: () => void) => () => {
    const [settings, setSettings] = useState(loadSettings)
    return useTours({ settings, setSettings, notify })
}

describe('late answers after unmount', () => {
    /** An `indexedDB.open` that only answers when the test says so. */
    function slowDatabase() {
        const request = {} as {
            result?: unknown
            error?: Error
            onsuccess: () => void
            onerror: () => void
        }
        vi.spyOn(indexedDB, 'open').mockReturnValue(request as unknown as IDBOpenDBRequest)
        const getAll = () => {
            const read = { result: [] } as { result: never[]; onsuccess?: () => void }
            queueMicrotask(() => read.onsuccess!())
            return read
        }
        return {
            succeed: () => {
                request.result = { transaction: () => ({ objectStore: () => ({ getAll }) }) }
                request.onsuccess()
            },
            fail: () => {
                request.error = new Error('locked')
                request.onerror()
            },
        }
    }

    it('starts no sync when the tours arrive too late', async () => {
        signIn('slow-success')
        const db = slowDatabase()
        const fetch = syncServer('slow-success')
        mount(useSpied(vi.fn()))
        unmount()

        db.succeed()
        await settle()

        expect(fetch).not.toHaveBeenCalled()
    })

    it('reports nothing when reading the tours fails too late', async () => {
        signIn('slow-failure')
        const db = slowDatabase()
        const notify = vi.fn()
        mount(useSpied(notify))
        unmount()

        db.fail()
        await settle()

        expect(notify).not.toHaveBeenCalled()
    })

    /** Mounts, leaves the first sync request open with another one queued, and unmounts. */
    async function unmountWhileSyncing(user: string) {
        signIn(user)
        const answer = deferred<Response>()
        const fetch = vi.fn(() => answer.promise)
        vi.stubGlobal('fetch', fetch)
        const notify = vi.fn()
        const app = mount(useSpied(notify))
        await until(() => expect(fetch).toHaveBeenCalled())
        act(() => void app.current.sync.run())
        unmount()
        return { answer, fetch, notify }
    }

    it('does not change the account', async () => {
        const { answer, fetch, notify } = await unmountWhileSyncing('late-owner')
        store.saveRiderUpdatedAt('2026-05-01T00:00:00.000Z')

        answer.resolve(new Response('{}', { headers: { 'X-Sync-User': 'intruder' } }))
        await settle()

        expect(loadSyncUser()).toBe('late-owner')
        expect(loadRiderUpdatedAt()).toBe('2026-05-01T00:00:00.000Z')
        expect(notify).not.toHaveBeenCalled()
        expect(fetch).toHaveBeenCalledTimes(1)
    })

    it('takes over neither tours nor rider data', async () => {
        const { answer, fetch } = await unmountWhileSyncing('late-data')
        const rider = { ftp: 300, weight: 60, updatedAt: '2026-06-01T00:00:00.000Z' }
        const payload = { version: 1, tours: [tour({ id: 'remote' })], deleted: {}, rider, need: [] }

        answer.resolve(new Response(JSON.stringify(payload), { headers: { 'X-Sync-User': 'late-data' } }))
        await settle()

        expect(await loadTours()).toEqual([])
        expect(loadSettings().ftp).toBe(200)
        expect(loadRiderUpdatedAt()).toBe('')
        expect(fetch).toHaveBeenCalledTimes(1)
    })

    it('does not route after a late answer of the routing server', async () => {
        vi.useFakeTimers()
        const answer = deferred<Response>()
        const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
            if (init?.method === 'POST') throw new TypeError('down')
            return answer.promise
        })
        vi.stubGlobal('fetch', fetch)
        localStorage.setItem(store.privateKey('draft'), JSON.stringify({ strokes: [[[15, 47]], [[15.1, 47]]] }))
        mount(usePlanner)
        // the probe interval only starts once this `act` has rendered the offline state
        await act(() => vi.advanceTimersByTimeAsync(100))
        await act(() => vi.advanceTimersByTimeAsync(5100))
        expect(fetch).toHaveBeenCalledTimes(2)

        unmount()
        answer.resolve(new Response('', { status: 404 }))
        await act(() => vi.advanceTimersByTimeAsync(100))

        expect(fetch).toHaveBeenCalledTimes(2)
        expect(vi.getTimerCount()).toBe(0)
    })
})

describe('successful recovery', () => {
    it('shows the route that was asked for once the server is back', async () => {
        vi.useFakeTimers()
        const coords = [
            [15, 47, 400],
            [15.1, 47, 410],
        ]
        const properties = {
            'track-length': '7600',
            'filtered ascend': '10',
            messages: [
                ['Distance', 'WayTags'],
                ['7600', 'highway=residential surface=asphalt'],
            ],
        }
        const geojson = JSON.stringify({ features: [{ properties, geometry: { coordinates: coords } }] })
        let up = false
        const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
            if (!up) throw new TypeError('down')
            return init?.method === 'POST' ? new Response(geojson) : new Response('', { status: 404 })
        })
        vi.stubGlobal('fetch', fetch)
        localStorage.setItem(store.privateKey('draft'), JSON.stringify({ strokes: [[[15, 47]], [[15.1, 47]]] }))
        const planner = mount(usePlanner)
        await act(() => vi.advanceTimersByTimeAsync(100))
        expect(planner.current.state.offline).toBe(true)

        up = true
        await act(() => vi.advanceTimersByTimeAsync(5100))
        await act(() => vi.advanceTimersByTimeAsync(100))

        const body = new URLSearchParams(String(fetch.mock.calls.at(-1)![1]!.body))
        expect(body.get('lonlats')).toBe('15.000000,47.000000|15.100000,47.000000')
        expect(body.get('profile')).toBe('ride')
        expect(body.get('format')).toBe('geojson')
        expect(planner.current.state).toMatchObject({ error: '', offline: false, routing: false })
        expect(planner.current.state.route).toMatchObject({ coords, distance: 7600 })

        const calls = fetch.mock.calls.length
        await act(() => vi.advanceTimersByTimeAsync(20_000))
        expect(fetch).toHaveBeenCalledTimes(calls)
    })
})

describe('deleting and restoring', () => {
    async function deleteOne(user: string) {
        signIn(user)
        await changeTours(() => [tour({ id: 'x' })])
        noSyncServer()
        const app = mount(useApp)
        await until(() => expect(app.current.tours).toHaveLength(1))
        await act(() => app.current.remove(app.current.tours![0]))
        expect(Object.keys(await loadDeletedTours())).toEqual(['x'])
        return { app, undo: app.current.toasts.find(t => t.action)!.action! }
    }

    it('restores within the same account', async () => {
        const { app, undo } = await deleteOne('undo-same')

        act(() => undo.run())
        await until(() => expect(app.current.tours).toHaveLength(1))

        expect((await loadTours()).map(t => t.id)).toEqual(['x'])
        expect(await loadDeletedTours()).toEqual({})
    })

    it('restores nothing after the account changed', async () => {
        const { undo } = await deleteOne('undo-anna')

        signIn('undo-ben')
        act(() => undo.run())
        await settle()

        expect(await loadTours()).toEqual([])
        expect(await loadDeletedTours()).toEqual({})
        signIn('undo-anna')
        expect(await loadTours()).toEqual([])
        expect(Object.keys(await loadDeletedTours())).toEqual(['x'])
    })

    /** The transaction is aborted by its first write, which comes after the change callback. */
    async function abortedWrite(user: string, write: 'put' | 'delete', seed: string[], deleted = {}) {
        signIn(user)
        await changeTours((_, markers) => {
            Object.assign(markers, deleted)
            return seed.map(id => tour({ id }))
        })
        noSyncServer()
        const notify = vi.fn()
        const app = mount(useSpied(notify))
        await until(() => expect(app.current.sync.status.mode).toBe('unavailable'))
        vi.spyOn(IDBObjectStore.prototype, write).mockImplementation(function (this: IDBObjectStore) {
            this.transaction.abort()
            return {} as never
        })
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        return { app, notify }
    }

    it('notes no deletion when deleting fails', async () => {
        const { app, notify } = await abortedWrite('abort-remove', 'delete', ['x'])

        await act(() => app.current.remove(app.current.tours![0]))

        expect((await loadTours()).map(t => t.id)).toEqual(['x'])
        expect(await loadDeletedTours()).toEqual({})
        expect(notify.mock.calls).toEqual([['Löschen hat nicht geklappt.']])
        expect(vi.getTimerCount()).toBe(0)
    })

    it('keeps the deletion note when restoring fails', async () => {
        const deleted = { y: '2026-05-02T00:00:00.000Z' }
        const { app, notify } = await abortedWrite('abort-add', 'put', [], deleted)

        await act(async () => void (await app.current.add([tour({ id: 'y' })])))

        expect(await loadTours()).toEqual([])
        expect(await loadDeletedTours()).toEqual(deleted)
        expect(notify.mock.calls).toEqual([[expect.stringContaining('Speichern hat nicht geklappt')]])
        expect(vi.getTimerCount()).toBe(0)
    })
})

/** Makes the first `write` abort its transaction. */
const abortOn = (write: 'put' | 'delete') =>
    vi.spyOn(IDBObjectStore.prototype, write).mockImplementation(function (this: IDBObjectStore) {
        this.transaction.abort()
        return {} as never
    })

describe('writes that finish after unmount', () => {
    it.each(['succeeds', 'fails'])('stays quiet when the write %s', async outcome => {
        signIn(`unmounted-write-${outcome}`)
        await changeTours(() => [tour({ id: 'x' })])
        const fetch = vi.fn(async () => new Response('', { status: 404 }))
        vi.stubGlobal('fetch', fetch)
        const notify = vi.fn()
        const app = mount(useSpied(notify))
        await until(() => expect(app.current.sync.status.mode).toBe('unavailable'))
        if (outcome === 'fails') abortOn('delete')
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const calls = fetch.mock.calls.length

        const write = app.current.remove(app.current.tours![0])
        unmount()
        await write

        // the write itself is completed, including the note of the deletion
        expect(await loadTours()).toHaveLength(outcome === 'fails' ? 1 : 0)
        expect(Object.keys(await loadDeletedTours())).toEqual(outcome === 'fails' ? [] : ['x'])
        expect(notify).not.toHaveBeenCalled()
        expect(vi.getTimerCount()).toBe(0)
        expect(fetch).toHaveBeenCalledTimes(calls)
    })
})

describe('account changes during a write', () => {
    /** Keeps a readwrite transaction open, so that later transactions of this account wait until it is released. */
    async function holdWrites(user: string) {
        const db = await new Promise<IDBDatabase>(resolve => {
            const request = indexedDB.open(`bike-tour-planner:${user}`)
            request.onsuccess = () => resolve(request.result)
        })
        const store = db.transaction('tours', 'readwrite').objectStore('tours')
        let held = true
        const spin = () => {
            if (held) store.count().onsuccess = spin
        }
        spin()
        return () => {
            held = false
        }
    }

    /**
     * Account `a` with one tour and account `b` with another; the app is signed in as `a` and waits for the first
     * answer of the sync server. Later requests find no server.
     */
    async function twoAccounts(a: string, b: string) {
        signIn(b)
        await changeTours(() => [tour({ id: 'bens' })])
        signIn(a)
        await changeTours(() => [tour({ id: 'annas' })])
        const answer = deferred<Response>()
        const fetch = vi.fn(async () => new Response('', { status: 404 })).mockImplementationOnce(() => answer.promise)
        vi.stubGlobal('fetch', fetch)
        const notify = vi.fn()
        const app = mount(useSpied(notify))
        await until(() => expect(fetch).toHaveBeenCalled())
        return { app, answer, notify }
    }

    const answerAs = (user: string, tours = [] as ReturnType<typeof tour>[], rider?: object) =>
        new Response(JSON.stringify({ version: 1, tours, deleted: {}, rider, need: [] }), {
            headers: { 'X-Sync-User': user },
        })

    it('keeps the list of the new account when a write of the old one finishes', async () => {
        const { app, answer, notify } = await twoAccounts('write-anna', 'write-ben')
        const release = await holdWrites('write-anna')
        const write = app.current.remove(tour({ id: 'annas' }))

        answer.resolve(answerAs('write-ben'))
        await until(() => expect(app.current.tours?.map(t => t.id)).toEqual(['bens']))
        release()
        await act(() => write)
        await settle()

        expect(app.current.tours?.map(t => t.id)).toEqual(['bens'])
        expect(notify.mock.calls).toEqual([[expect.stringContaining('Angemeldet als write-ben')]])
        expect(Object.keys(await loadDeletedTours(':write-anna'))).toEqual(['annas'])
        expect(await loadDeletedTours()).toEqual({})
        signIn('write-anna')
        expect(await loadTours()).toEqual([])
    })

    it('merges with the deletions of the account the sync belongs to', async () => {
        const now = new Date().toISOString()
        const { app, answer } = await twoAccounts('merge-anna', 'merge-ben')
        await saveDeletedTours({ 'annas-gone': now }, ':merge-anna')
        await saveDeletedTours({ 'bens-gone': now }, ':merge-ben')
        // the sync has read the local state already and now merges only after the release
        const release = await holdWrites('merge-anna')
        const rider = { ftp: 300, weight: 60, updatedAt: now }
        answer.resolve(answerAs('merge-anna', [tour({ id: 'remote' })], rider))
        await settle()

        signIn('merge-ben')
        release()
        await until(() => expect(app.current.tours?.map(t => t.id)).toEqual(['bens']))

        expect(Object.keys(await loadDeletedTours(':merge-anna'))).toEqual(['annas-gone'])
        expect(Object.keys(await loadDeletedTours(':merge-ben'))).toEqual(['bens-gone'])
        expect((await loadTours()).map(t => t.id)).toEqual(['bens'])
        expect(loadSettings().ftp).toBe(200)
        signIn('merge-anna')
        expect((await loadTours()).map(t => t.id).sort()).toEqual(['annas', 'remote'])
    })

    it('discards a late answer for another account once a third one is signed in', async () => {
        const now = new Date().toISOString()
        signIn('third-carl')
        await changeTours(() => [tour({ id: 'carls' })])
        const { app, answer, notify } = await twoAccounts('third-anna', 'third-ben')

        // another tab
        signIn('third-carl')
        store.saveRiderUpdatedAt(now)
        answer.resolve(answerAs('third-ben'))
        await until(() => expect(app.current.tours?.map(t => t.id)).toEqual(['carls']))
        await settle()

        expect(loadSyncUser()).toBe('third-carl')
        expect(loadRiderUpdatedAt()).toBe(now)
        expect(app.current.tours?.map(t => t.id)).toEqual(['carls'])
        expect(notify).not.toHaveBeenCalled()
        const { calls } = vi.mocked(fetch).mock
        const expected = calls.map(c => (c[1]!.headers as Record<string, string>)['X-Sync-Expect'])
        expect(expected).toEqual(['third-anna', 'third-carl'])
    })
})

const useWithSettings = (notify: () => void) => () => {
    const [settings, setSettings] = useState(loadSettings)
    return { settings, ...useTours({ settings, setSettings, notify }) }
}

describe('account changes between two syncs', () => {
    const bensRider = { ftp: 210, weight: 60, updatedAt: '2026-06-01T00:00:00.000Z' }

    /** What another tab writes for its account. */
    function storeRider({ ftp, weight, updatedAt }: typeof bensRider) {
        store.saveSettings({ ...loadSettings(), ftp, weight })
        store.saveRiderUpdatedAt(updatedAt)
    }

    /** The app has synced for Anna and is idle when another tab switches to Ben, who has other rider values. */
    async function switchedElsewhere() {
        signIn('between-ben')
        await changeTours(() => [tour({ id: 'bens' })])
        signIn('between-anna')
        await changeTours(() => [tour({ id: 'annas' })])
        storeRider({ ftp: 300, weight: 80, updatedAt: '2026-05-01T00:00:00.000Z' })
        const fetch = syncServer('between-anna')
        const notify = vi.fn()
        const app = mount(useWithSettings(notify))
        await until(() => expect(app.current.sync.status.mode).toBe('ok'))
        expect(app.current.tours?.map(t => t.id)).toEqual(['annas'])
        expect(app.current.settings).toMatchObject({ ftp: 300, weight: 80 })

        signIn('between-ben')
        storeRider(bensRider)
        fetch.mockClear()
        return { app, fetch }
    }

    const goOffline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

    it('loads the tours and rider values of the new account while offline', async () => {
        const { app, fetch } = await switchedElsewhere()
        goOffline()

        act(() => void app.current.sync.run())
        await until(() => expect(app.current.sync.status.mode).toBe('offline'))

        expect(app.current.tours?.map(t => t.id)).toEqual(['bens'])
        expect(app.current.settings).toMatchObject({ ftp: 210, weight: 60 })
        expect(app.current.sync.status.user).toBeUndefined()
        expect(loadRiderUpdatedAt()).toBe(bensRider.updatedAt)
        expect(fetch).not.toHaveBeenCalled()
    })

    it.each<[string, () => Promise<Response>, string]>([
        [
            'answers',
            async () =>
                new Response(JSON.stringify({ version: 1, tours: [], deleted: {}, need: [] }), {
                    headers: { 'X-Sync-User': 'between-ben' },
                }),
            'ok',
        ],
        ['does not exist (HTTP 404)', async () => new Response('', { status: 404 }), 'unavailable'],
        ['cannot be reached', () => Promise.reject(new TypeError('down')), 'offline'],
    ])('shows and sends only data of the new account when the server %s', async (_name, respond, mode) => {
        const { app, fetch } = await switchedElsewhere()
        fetch.mockImplementation(respond)

        act(() => void app.current.sync.run())
        await until(() => {
            expect(fetch).toHaveBeenCalled()
            expect(app.current.sync.status.mode).toBe(mode)
        })
        await settle()

        expect(loadSyncUser()).toBe('between-ben')
        expect(app.current.tours?.map(t => t.id)).toEqual(['bens'])
        expect(app.current.settings).toMatchObject({ ftp: 210, weight: 60 })
        expect(fetch).toHaveBeenCalledTimes(1)
        const init = fetch.mock.calls[0][1]!
        const body = JSON.parse(String(init.body))
        expect((init.headers as Record<string, string>)['X-Sync-Expect']).toBe('between-ben')
        expect(Object.keys(body.known)).toEqual(['bens'])
        expect(body.rider).toEqual(bensRider)
    })

    it('follows another tab at once, also with its later rider values', async () => {
        const { app } = await switchedElsewhere()
        goOffline()

        act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'sync-user' })))
        await until(() => expect(app.current.tours?.map(t => t.id)).toEqual(['bens']))

        storeRider({ ...bensRider, ftp: 250, updatedAt: '2026-06-02T00:00:00.000Z' })
        act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'rider-updated-at' })))
        expect(app.current.settings).toMatchObject({ ftp: 250, weight: 60 })
    })

    it('refuses a write on the stale list and loads the current one', async () => {
        const { app } = await switchedElsewhere()
        goOffline()

        await act(() => app.current.remove(tour({ id: 'annas' })))
        await until(() => expect(app.current.tours?.map(t => t.id)).toEqual(['bens']))

        expect((await loadTours(':between-anna')).map(t => t.id)).toEqual(['annas'])
        expect(await loadDeletedTours(':between-anna')).toEqual({})
        expect(await loadDeletedTours()).toEqual({})
    })
})

describe('deletion notes of a sync', () => {
    const remoteDeletion = async (user: string) => {
        signIn(user)
        await changeTours(() => [tour({ id: 'x' })])
        const now = new Date().toISOString()
        await saveDeletedTours({ old: now })
        const body = JSON.stringify({ version: 1, tours: [], deleted: { x: now }, need: [] })
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response(body, { headers: { 'X-Sync-User': user } })),
        )
        return now
    }

    it('stay as they were when the sync transaction is aborted', async () => {
        const now = await remoteDeletion('abort-sync')
        abortOn('delete')

        const app = mount(useApp)
        await until(() => expect(app.current.sync.status.mode).toBe('error'))

        expect((await loadTours()).map(t => t.id)).toEqual(['x'])
        expect(await loadDeletedTours()).toEqual({ old: now })
    })

    it('keep what was noted locally while the sync was committing', async () => {
        const now = await remoteDeletion('concurrent-note')
        const original = IDBObjectStore.prototype.delete
        let concurrent: Promise<unknown> | undefined
        vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
            // Another tab starts its write before the sync commits.
            concurrent = saveDeletedTours({ other: now })
            return original.call(this, key)
        })

        const app = mount(useApp)
        await until(() => expect(app.current.sync.status.mode).toBe('ok'))
        await concurrent

        expect(await loadTours()).toEqual([])
        expect(await loadDeletedTours()).toEqual({ old: now, other: now, x: now })
    })
})

describe('account context and deletion races', () => {
    /** Delays the next readonly IndexedDB `getAll` on `dbName` until `release` is called. */
    function delayNextRead(dbName: string) {
        const original = IDBObjectStore.prototype.getAll
        let blocked = true
        const readStarted = deferred<void>()
        const release = deferred<void>()
        vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(function (
            this: IDBObjectStore,
            ...args: unknown[]
        ) {
            const req = Reflect.apply(original, this, args) as IDBRequest<unknown[]>
            if (blocked && this.transaction.db.name === dbName && this.transaction.mode === 'readonly') {
                blocked = false
                const fake = {} as IDBRequest<unknown[]>
                readStarted.resolve()
                req.addEventListener('success', ev => {
                    release.promise.then(() => {
                        Object.defineProperty(fake, 'result', { configurable: true, value: req.result })
                        fake.onsuccess?.call(fake, ev)
                    })
                })
                req.addEventListener('error', ev => {
                    release.promise.then(() => {
                        Object.defineProperty(fake, 'error', { configurable: true, value: req.error })
                        fake.onerror?.call(fake, ev)
                    })
                })
                return fake
            }
            return req
        })
        return { readStarted: readStarted.promise, release: () => release.resolve() }
    }

    it('does not send stale or mixed account data when account changes during loadTours', async () => {
        const now = new Date().toISOString()
        signIn('race-a')
        await changeTours(() => [tour({ id: 'A1' })])
        await saveDeletedTours({ A2: now }, ':race-a')
        signIn('race-b')
        await changeTours(() => [tour({ id: 'B1' })])
        await saveDeletedTours({ B2: now }, ':race-b')
        signIn('race-a')

        const calls: Array<{
            expected?: string
            body: { tours: Array<{ id: string }>; deleted: Record<string, string>; known?: Record<string, string> }
        }> = []
        const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
            const expected = (init?.headers as Record<string, string> | undefined)?.['X-Sync-Expect']
            const body = JSON.parse(String(init?.body))
            calls.push({ expected, body })
            const user = expected === 'race-b' ? 'race-b' : 'race-a'
            return new Response(JSON.stringify({ version: 1, tours: [], deleted: {}, need: [] }), {
                headers: { 'X-Sync-User': user },
            })
        })
        vi.stubGlobal('fetch', fetch)

        const app = mount(useApp)
        await until(() => expect(app.current.sync.status.mode).toBe('ok'))
        expect(app.current.tours?.map(t => t.id)).toEqual(['A1'])

        calls.length = 0
        const { readStarted, release } = delayNextRead('bike-tour-planner:race-a')
        act(() => void app.current.sync.run())
        await readStarted

        signIn('race-b')
        release()
        await until(() => expect(app.current.tours?.map(t => t.id)).toEqual(['B1']))
        await until(() => expect(app.current.sync.status.user).toBe('race-b'))
        await settle()

        expect(calls.length).toBeGreaterThanOrEqual(1)
        expect(calls.every(c => c.expected === 'race-b')).toBe(true)
        for (const call of calls) {
            expect(call.body.tours.map(t => t.id)).not.toContain('A1')
            expect(Object.keys(call.body.known ?? {})).toEqual(['B1'])
            expect(Object.keys(call.body.deleted)).toEqual(['B2'])
        }
        expect(app.current.tours?.map(t => t.id)).toEqual(['B1'])
    })

    it('blocks writes on a stale tour list while the new account is still loading', async () => {
        signIn('stale-anna')
        await changeTours(() => [tour({ id: 'shared', name: 'Annas Tour' })])
        signIn('stale-ben')
        await changeTours(() => [tour({ id: 'shared', name: 'Bens Tour' })])
        signIn('stale-anna')

        const answer = deferred<Response>()
        const fetch = vi.fn(async () => new Response('', { status: 404 })).mockImplementationOnce(() => answer.promise)
        vi.stubGlobal('fetch', fetch)
        const app = mount(useApp)
        await until(() => expect(fetch).toHaveBeenCalled())
        expect(app.current.tours).toEqual([expect.objectContaining({ id: 'shared', name: 'Annas Tour' })])
        const staleRemove = app.current.remove
        const annasShared = app.current.tours![0]

        const { readStarted, release } = delayNextRead('bike-tour-planner:stale-ben')
        answer.resolve(
            new Response(JSON.stringify({ version: 1, tours: [], deleted: {}, need: [] }), {
                headers: { 'X-Sync-User': 'stale-ben' },
            }),
        )
        await readStarted
        await act(async () => {})
        expect(app.current.tours).toBeNull()

        await act(async () => {
            await staleRemove(annasShared)
        })

        release()
        await until(() =>
            expect(app.current.tours).toEqual([expect.objectContaining({ id: 'shared', name: 'Bens Tour' })]),
        )
        await settle()

        // the new account is loaded completely now, but the callback still belongs to the old one
        await act(async () => {
            await staleRemove(annasShared)
        })
        expect(app.current.tours).toEqual([expect.objectContaining({ id: 'shared', name: 'Bens Tour' })])

        expect(loadSyncUser()).toBe('stale-ben')
        expect((await loadTours()).map(t => [t.id, t.name])).toEqual([['shared', 'Bens Tour']])
        expect(await loadDeletedTours()).toEqual({})
        signIn('stale-anna')
        expect((await loadTours()).map(t => [t.id, t.name])).toEqual([['shared', 'Annas Tour']])
        expect(await loadDeletedTours()).toEqual({})

        // a callback of the current account still deletes, and only there
        signIn('stale-ben')
        await act(() => app.current.remove(app.current.tours![0]))
        expect(await loadTours()).toEqual([])
        expect(Object.keys(await loadDeletedTours())).toEqual(['shared'])
        expect((await loadTours(':stale-anna')).map(t => t.name)).toEqual(['Annas Tour'])
        expect(await loadDeletedTours(':stale-anna')).toEqual({})
    })

    it('keeps a newer deletion note written while restoring or importing tours', async () => {
        const oldDel = '2026-05-01T10:00:00.000Z'
        const newerDel = '2026-05-02T10:00:00.000Z'
        signIn('add-concurrent-delete')
        await saveDeletedTours({ x: oldDel, y: oldDel, other: oldDel })
        noSyncServer()

        const app = mount(useApp)
        await until(() => expect(app.current.tours).toEqual([]))

        const original = IDBObjectStore.prototype.put
        let injected = false
        let concurrent: Promise<unknown> | undefined
        vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
            this: IDBObjectStore,
            ...args: unknown[]
        ) {
            if (!injected) {
                injected = true
                // Another tab deletes `x` again as the import is being committed.
                concurrent = changeTours((tours, deleted) => {
                    deleted.x = newerDel
                    return tours.filter(tour => tour.id !== 'x')
                })
            }
            return Reflect.apply(original, this, args) as IDBRequest<IDBValidKey>
        })

        const result = await act(() => app.current.add([tour({ id: 'x' }), tour({ id: 'y' })]))
        await concurrent

        expect(result).toEqual({ added: 2, merged: 0, same: 0 })
        expect(await loadDeletedTours()).toEqual({ x: newerDel, other: oldDel })
        expect((await loadTours()).map(tour => tour.id)).toEqual(['y'])
    })
})

describe('account transitions with pending operations', () => {
    it('replaces the old list on storage events before the old request returns', async () => {
        signIn('pending-b')
        await changeTours(() => [tour({ id: 'B' })])
        signIn('pending-a')
        await changeTours(() => [tour({ id: 'A' })])
        const answer = deferred<Response>()
        const fetch = vi.fn(async () => new Response('', { status: 404 })).mockImplementationOnce(() => answer.promise)
        vi.stubGlobal('fetch', fetch)
        const app = mount(useApp)
        await until(() => expect(fetch).toHaveBeenCalledOnce())
        expect(app.current.tours?.[0].id).toBe('A')
        signIn('pending-b')
        act(() => {
            window.dispatchEvent(new StorageEvent('storage', { key: 'sync-user' }))
        })
        expect(app.current.tours).toBeNull()
        await until(() => expect(app.current.tours?.[0].id).toBe('B'))
        await act(async () => {
            answer.resolve(new Response('', { headers: { 'X-Sync-User': 'pending-c' } }))
        })
        await settle()
        expect(loadSyncUser()).toBe('pending-b')
        expect(app.current.tours?.[0].id).toBe('B')
    })

    it('can undo an anonymous deletion after first sign-in inherits the same database', async () => {
        await changeTours(() => [tour({ id: 'inherited' })])
        const answer = deferred<Response>()
        vi.stubGlobal(
            'fetch',
            vi.fn(() => answer.promise),
        )
        const app = mount(useApp)
        await until(() => expect(app.current.sync.status.mode).toBe('syncing'))
        await act(() => app.current.remove(app.current.tours![0]))
        const undo = app.current.toasts.find(t => t.action)!.action!
        answer.resolve(
            new Response(JSON.stringify({ version: 1, tours: [], deleted: {}, need: [] }), {
                headers: { 'X-Sync-User': 'first' },
            }),
        )
        await until(() => expect(app.current.sync.status.mode).toBe('ok'))
        expect(loadSyncUser()).toBe('first')
        act(() => undo.run())
        await until(() => expect(app.current.tours?.[0]?.id).toBe('inherited'))
        expect(await loadDeletedTours()).toEqual({})
        expect((await loadTours('')).map(t => t.id)).toEqual(['inherited'])
    })

    it('does not publish a late deletion over a committed restore from another tab', async () => {
        signIn('late-delete')
        await changeTours(() => [tour({ id: 'x' })])
        noSyncServer()
        const app = mount(useApp)
        await until(() => expect(app.current.sync.status.mode).toBe('unavailable'))
        const write = store.changeTours
        vi.spyOn(store, 'changeTours').mockImplementationOnce(async (fn, key) => {
            const result = await write(fn, key)
            await write((_, deleted) => {
                delete deleted.x
                return [tour({ id: 'x', name: 'restored' })]
            }, key)
            return result
        })
        await act(() => app.current.remove(app.current.tours![0]))
        expect((await loadTours())[0].name).toBe('restored')
        expect(await loadDeletedTours()).toEqual({})
        expect(app.current.tours?.[0]?.name).toBe('restored')
        expect(app.current.toasts.some(t => t.action)).toBe(false)
    })
})

it('finishes an anonymous write in the first account without losing undo', async () => {
    await changeTours(() => [tour({ id: 'in-flight' })])
    noSyncServer()
    const app = mount(useApp)
    await until(() => expect(app.current.sync.status.mode).toBe('unavailable'))
    const write = store.changeTours
    vi.spyOn(store, 'changeTours').mockImplementationOnce(async (fn, key) => {
        const result = await write(fn, key)
        store.saveSyncUser('first-during-write')
        return result
    })
    await act(() => app.current.remove(app.current.tours![0]))
    expect(app.current.tours).toEqual([])
    expect(Object.keys(await loadDeletedTours())).toEqual(['in-flight'])
    const undo = app.current.toasts.find(t => t.action)!.action!
    act(() => undo.run())
    await until(() => expect(app.current.tours?.[0]?.id).toBe('in-flight'))
    expect(await loadDeletedTours()).toEqual({})
})

it('preserves a concurrent newer marker after the delete transaction', async () => {
    signIn('concurrent-marker')
    await changeTours(() => [tour({ id: 'x' })])
    noSyncServer()
    const app = mount(useApp)
    await until(() => expect(app.current.sync.status.mode).toBe('unavailable'))
    const write = store.changeTours
    const newer = { x: '2030-01-01T00:00:00.000Z' }
    vi.spyOn(store, 'changeTours').mockImplementationOnce(async (fn, key) => {
        const result = await write(fn, key)
        await saveDeletedTours(newer, key)
        return result
    })
    await act(() => app.current.remove(app.current.tours![0]))
    expect(await loadDeletedTours()).toEqual(newer)
    expect(app.current.toasts.some(t => t.action)).toBe(false)
})

it('reserves the original database for the first confirmed owner even when the upload sees a new user', async () => {
    await changeTours(() => [tour({ id: 'first-account' })])
    const fetch = syncServer('second')
    fetch.mockResolvedValueOnce(
        Response.json(
            { version: 1, tours: [], deleted: {}, need: ['first-account'] },
            { headers: { 'X-Sync-User': 'first' } },
        ),
    )
    const app = mount(useApp)
    await until(() => expect(app.current.sync.status.mode).toBe('ok'))
    expect(localStorage.getItem('first-sync-user')).toBe('first')
    expect(loadSyncUser()).toBe('second')
    expect(app.current.tours).toEqual([])
    expect(new Headers(fetch.mock.calls[1][1]?.headers).get('X-Sync-Expect')).toBe('first')
    const last = JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body))
    expect(last.known).not.toHaveProperty('first-account')
    expect((await loadTours('')).map(t => t.id)).toEqual(['first-account'])
})
