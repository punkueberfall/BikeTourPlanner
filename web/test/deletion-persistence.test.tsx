// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { changeTours, loadSettings, loadTourSnapshot, TourDatabaseBlockedError } from '../src/lib/store'
import { hashText, mergeSync, syncWithServer, type SyncPayload } from '../src/lib/sync'
import { useTours } from '../src/useTours'
import { useToasts } from '../src/useToasts'
import { tour } from './helpers'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const blank = (): SyncPayload => ({ version: 1, tours: [], deleted: {} })
const originalTour = tour({ id: 'x' })
let root: Root | undefined

function unmount() {
    if (root) act(() => root?.unmount())
    root = undefined
}

afterEach(() => {
    unmount()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    localStorage.clear()
})

const signIn = (user: string) => {
    localStorage.setItem('first-sync-user', 'another-account')
    localStorage.setItem('sync-user', user)
}

const useApp = () => {
    const [settings, setSettings] = useState(loadSettings)
    const { notify, toasts } = useToasts()
    return { ...useTours({ settings, setSettings, notify }), toasts }
}

function mount() {
    const app = {} as { current: ReturnType<typeof useApp> }
    function Harness() {
        app.current = useApp()
        return null
    }
    const mounted = createRoot(document.createElement('div'))
    root = mounted
    act(() => mounted.render(<Harness />))
    return app
}

function server(owner: string) {
    let state = { ...blank(), tours: [originalTour] }
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
        const body: SyncPayload & { known: Record<string, string> } = JSON.parse(String(init?.body))
        state = mergeSync(state, body)
        const hashes = new Map(state.tours.map(t => [t.id, hashText(JSON.stringify(t))]))
        const need = Object.keys(body.known).filter(id => body.known[id] !== hashes.get(id))
        const tours = state.tours.filter(t => body.known[t.id] !== hashes.get(t.id))
        return new Response(JSON.stringify({ ...state, tours, need }), { headers: { 'X-Sync-User': owner } })
    })
    vi.stubGlobal('fetch', fetch)
    return { fetch, snapshot: () => state }
}

const ready = (app: ReturnType<typeof mount>) =>
    vi.waitFor(async () => {
        await act(() => new Promise(resolve => setTimeout(resolve, 10)))
        expect(app.current.sync.status.mode).toBe('ok')
    })

async function syncOtherDevice(owner: string) {
    const account = `:second-device-${owner}`
    const local = { version: 1 as const, ...(await loadTourSnapshot(account)) }
    const result = await syncWithServer(local, '', owner)
    if (result.status !== 'ok') throw new Error(result.status)
    await changeTours((tours, deleted) => {
        const merged = mergeSync({ version: 1, tours, deleted }, result.payload)
        for (const id of Object.keys(deleted)) delete deleted[id]
        Object.assign(deleted, merged.deleted)
        return merged.tours
    }, account)
    return loadTourSnapshot(account)
}

it('syncs a persisted delete and its undo even when LocalStorage is full', async () => {
    vi.setSystemTime(new Date())
    const owner = 'local-storage-quota'
    signIn(owner)
    const remote = server(owner)
    expect((await syncOtherDevice(owner)).tours).toEqual([originalTour])
    const app = mount()
    await ready(app)

    const original = Storage.prototype.setItem
    const writes = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
        if (key.startsWith('deleted-tours')) throw new DOMException('Full', 'QuotaExceededError')
        original.call(this, key, value)
    })
    await act(() => app.current.remove(app.current.tours![0]))
    const undo = app.current.toasts.find(toast => toast.action)?.action
    expect(undo).toBeDefined()
    const deletion = await loadTourSnapshot()
    expect(deletion).toEqual({ tours: [], deleted: { x: expect.any(String) } })
    await act(() => app.current.sync.run())
    expect(await syncOtherDevice(owner)).toEqual(deletion)

    await act(() => {
        undo!.run()
        return new Promise(resolve => setTimeout(resolve, 10))
    })
    await vi.waitFor(async () => {
        await act(() => new Promise(resolve => setTimeout(resolve, 10)))
        expect(app.current.tours?.map(t => t.id)).toEqual(['x'])
    })
    const restored = await loadTourSnapshot()
    expect(restored.deleted).toEqual({})
    expect(restored.tours[0].updatedAt! > deletion.deleted.x).toBe(true)
    await act(() => app.current.sync.run())
    expect(await syncOtherDevice(owner)).toEqual(restored)
    expect(writes.mock.calls.some(([key]) => key.startsWith('deleted-tours'))).toBe(false)

    await act(() => app.current.remove(app.current.tours![0]))
    unmount()
    const reloaded = mount()
    await ready(reloaded)
    expect(reloaded.current.tours).toEqual([])
    const finalDeletion = await loadTourSnapshot()
    expect(finalDeletion.deleted.x > restored.tours[0].updatedAt!).toBe(true)
    expect(await syncOtherDevice(owner)).toEqual(finalDeletion)
    expect(remote.snapshot().deleted).toEqual(finalDeletion.deleted)
})

it.each(['quota', 'abort'] as const)('rolls back both sides of the delete on IndexedDB %s', async fault => {
    const owner = `delete-failure-${fault}`
    signIn(owner)
    const remote = server(owner)
    expect((await syncOtherDevice(owner)).tours).toEqual([originalTour])
    const app = mount()
    await ready(app)
    const original = IDBObjectStore.prototype.put
    const write = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
        this: IDBObjectStore,
        ...args
    ) {
        if (this.name === 'deleted-tours' && fault === 'quota') throw new DOMException('Full', 'QuotaExceededError')
        const request = Reflect.apply(original, this, args) as IDBRequest<IDBValidKey>
        if (this.name === 'deleted-tours') request.addEventListener('success', () => this.transaction.abort())
        return request
    })
    await act(() => app.current.remove(app.current.tours![0]))
    expect(app.current.toasts.map(({ text, action }) => ({ text, action }))).toEqual([
        { text: 'Löschen hat nicht geklappt.', action: undefined },
    ])
    expect(app.current.tours).toEqual([originalTour])
    write.mockRestore()

    unmount()
    remote.fetch.mockClear()
    const reloaded = mount()
    await ready(reloaded)
    expect(reloaded.current.tours).toEqual([originalTour])
    expect(await loadTourSnapshot()).toEqual({ tours: [originalTour], deleted: {} })
    expect(await syncOtherDevice(owner)).toEqual({ tours: [originalTour], deleted: {} })
    for (const [, init] of remote.fetch.mock.calls) expect(JSON.parse(String(init?.body)).deleted).toEqual({})
})

it('keeps a sync snapshot coherent when a deletion commits before its reader resumes', async () => {
    signIn('atomic-sync-snapshot')
    await changeTours(() => [originalTour])
    const at = new Date().toISOString()
    const original = IDBObjectStore.prototype.getAll
    let writing: Promise<unknown> | undefined
    vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementationOnce(function (this: IDBObjectStore, ...args) {
        const request = Reflect.apply(original, this, args) as IDBRequest<unknown[]>
        const delayed = {} as IDBRequest<unknown[]>
        request.onsuccess = () => {
            // Hold the tour result until the other tab can commit under the read transaction's lock.
            writing = changeTours((_, deleted) => {
                deleted.x = at
                return []
            }).then(() => {
                Object.defineProperty(delayed, 'result', { value: request.result })
                delayed.onsuccess?.call(delayed, new Event('success'))
            })
        }
        return delayed
    })

    expect(await loadTourSnapshot()).toEqual({ tours: [originalTour], deleted: {} })
    expect(writing).toBeDefined()
    await writing
    expect(await loadTourSnapshot()).toEqual({ tours: [], deleted: { x: at } })
})

it('imports legacy markers after the old connection closes and never replays cleared markers', async () => {
    const owner = 'legacy-deletion-upgrade'
    signIn(owner)
    const at = new Date().toISOString()
    localStorage.setItem(`deleted-tours:${owner}`, JSON.stringify({ old: at, malformed: 12 }))
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(`bike-tour-planner:${owner}`, 1)
        request.onupgradeneeded = () => request.result.createObjectStore('tours', { keyPath: 'id' }).put(originalTour)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
    })
    try {
        await expect(loadTourSnapshot()).rejects.toBeInstanceOf(TourDatabaseBlockedError)
    } finally {
        old.close()
    }
    expect(await loadTourSnapshot()).toEqual({ tours: [originalTour], deleted: { old: at } })
    await changeTours((tours, deleted) => {
        delete deleted.old
        return tours
    })
    expect(await loadTourSnapshot()).toEqual({ tours: [originalTour], deleted: {} })
})
