// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../src/App'
import {
    changeTours,
    loadRiderUpdatedAt,
    loadSettings,
    loadSyncUser,
    loadTours,
    loadViewport,
    privateKey,
    saveRiderUpdatedAt,
    saveSettings,
    saveSyncUser,
    saveViewport,
} from '../src/lib/store'
import { usePlanner } from '../src/usePlanner'
import { useTours } from '../src/useTours'
import { route, tour } from './helpers'

vi.hoisted(() => {
    // App.tsx asks for the colour scheme while it is imported
    globalThis.matchMedia = (() => ({
        matches: false,
        addEventListener() {},
        removeEventListener() {},
    })) as unknown as typeof matchMedia
})
vi.mock('../src/ui/MapView', () => ({ default: () => null }))
vi.mock('virtual:pwa-register/react', () => ({
    useRegisterSW: () => ({ needRefresh: [false], updateServiceWorker() {} }),
}))

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const SINCE = '2026-05-01T00:00:00.000Z'
const DRAWN = [[[15, 47]], [[15.1, 47]]]
const EMPTY_PLAN = { strokes: [], name: '', tourId: null, route: null, routing: false, past: [], future: [] }

let closing: (() => void)[] = []

beforeEach(() => {
    localStorage.clear()
    vi.stubGlobal('scrollTo', () => {})
    vi.stubGlobal(
        'ResizeObserver',
        class {
            observe() {}
            disconnect() {}
            unobserve() {}
        },
    )
})

afterEach(() => {
    for (const close of closing) close()
    closing = []
    location.hash = ''
    vi.unstubAllGlobals()
})

/** React renders only when an `act` ends, so each try needs its own. */
const until = (check: () => void) =>
    vi.waitFor(async () => {
        await act(async () => {})
        check()
    })

const settle = () => act(() => new Promise<void>(r => setTimeout(r, 30)))

/** A sync server without any tours or riders; `user` is who is signed in. Routes are never answered by default. */
function syncServer(user: string) {
    const server = {
        user,
        riders: [] as { user: string; rider: unknown }[],
        route: vi.fn(() => new Promise<Response>(() => {})),
    }
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        if (!String(url).includes('/api/tours/sync')) return server.route()
        const expected = (init!.headers as Record<string, string>)['X-Sync-Expect']
        const { rider } = JSON.parse(String(init!.body))
        // the real server refuses data of somebody else
        if (rider && expected === server.user) server.riders.push({ user: expected, rider })
        return new Response(JSON.stringify({ version: 1, tours: [], deleted: {}, need: [] }), {
            headers: { 'X-Sync-User': server.user },
        })
    })
    return server
}

/** Signs in without telling the app, like another tab whose storage event is still on its way. */
function signIn(user: string) {
    if (!localStorage.getItem('first-sync-user')) localStorage.setItem('first-sync-user', user)
    localStorage.setItem('sync-user', user)
}
const announce = () => act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'sync-user' })))

const storeDraft = (over: object = {}) =>
    localStorage.setItem(
        privateKey('draft'),
        JSON.stringify({ strokes: DRAWN, name: 'Annas Plan', tourId: 'annas', route: route(), ...over }),
    )
const storedDraft = (user: string) => JSON.parse(localStorage.getItem(`draft:${user}`) ?? 'null')

function storeAnna(user: string, draft?: object) {
    signIn(user)
    saveSettings({ ...loadSettings(), ftp: 300, weight: 80 })
    saveRiderUpdatedAt(SINCE)
    storeDraft(draft)
}

const notify = () => {}
function useAccountState() {
    const planner = usePlanner()
    const [settings, setSettings] = useState(loadSettings)
    return { planner, settings, ...useTours({ settings, setSettings, notify }) }
}

/** One tab; `close` leaves the page like a reload does. */
function open() {
    const root = createRoot(document.createElement('div'))
    const tab = {} as { current: ReturnType<typeof useAccountState>; close: () => void }
    function Probe() {
        tab.current = useAccountState()
        return null
    }
    act(() => root.render(<Probe />))
    let isOpen = true
    tab.close = () => {
        if (!isOpen) return
        isOpen = false
        act(() => void window.dispatchEvent(new Event('pagehide')))
        act(() => root.unmount())
    }
    closing.push(tab.close)
    return tab
}

const syncedAs = (tab: ReturnType<typeof open>, user: string) =>
    until(() => expect(tab.current.sync.status).toMatchObject({ mode: 'ok', user }))

describe('private values in the browser storage', () => {
    it('are kept per account and come back with it', () => {
        storeAnna('anna')
        saveViewport({ center: [11.5, 48.1], zoom: 12 })

        saveSyncUser('ben')
        expect(loadSettings()).toMatchObject({ owner: 'ben', ftp: 200, weight: 75 })
        expect([loadRiderUpdatedAt(), loadViewport(), storedDraft('ben')]).toEqual(['', null, null])
        saveSettings({ ...loadSettings(), weight: 60 })

        saveSyncUser('anna')
        expect(loadSettings()).toMatchObject({ owner: 'anna', ftp: 300, weight: 80 })
        expect(loadRiderUpdatedAt()).toBe(SINCE)
        expect(loadViewport()).toEqual({ center: [11.5, 48.1], zoom: 12 })
        expect(storedDraft('anna').name).toBe('Annas Plan')
    })

    it('go to the account that was shown, even if another one is signed in by now', () => {
        storeAnna('anna')
        const shown = loadSettings()
        signIn('ben')

        saveSettings({ ...shown, ftp: 310 })
        saveRiderUpdatedAt('2026-06-01T00:00:00.000Z', shown.owner)
        saveViewport({ center: [11.5, 48.1], zoom: 12 }, shown.owner)

        expect(loadSettings()).toMatchObject({ ftp: 200, weight: 75 })
        expect([loadRiderUpdatedAt(), loadViewport()]).toEqual(['', null])
        signIn('anna')
        expect(loadSettings()).toMatchObject({ ftp: 310, weight: 80 })
        expect(loadViewport()).not.toBeNull()
    })

    it('of an older version stay unassigned, theme and lookups stay with the device', () => {
        signIn('anna')
        const old = { theme: 'dark', lookups: false, ftp: 300, weight: 80 }
        localStorage.setItem('settings', JSON.stringify(old))
        localStorage.setItem('rider-updated-at', SINCE)
        expect(loadSettings()).toMatchObject({ ...old, ftp: 200, weight: 75 })

        saveSyncUser('ben')
        expect(loadSettings()).toMatchObject({ theme: 'dark', lookups: false, ftp: 200, weight: 75 })
        expect(loadRiderUpdatedAt()).toBe('')
    })

    it('of an older version are dropped when they were left over from the previous account', () => {
        localStorage.setItem('first-sync-user', 'anna')
        localStorage.setItem('sync-user', 'ben')
        localStorage.setItem('settings', JSON.stringify({ theme: 'dark', ftp: 300, weight: 80 }))
        localStorage.setItem('rider-updated-at', '')
        expect(loadSettings()).toMatchObject({ theme: 'dark', ftp: 200, weight: 75 })
    })
})

describe('switching the account', () => {
    it('shows an empty planner and default rider to B, and gives A everything back, also after reloads', async () => {
        storeAnna('switch-anna')
        const server = syncServer('switch-anna')
        let tab = open()
        await syncedAs(tab, 'switch-anna')
        act(() => tab.current.planner.addStroke([[15.2, 47]]))
        expect(tab.current.planner.state.past).toHaveLength(1)
        const annasUndo = tab.current.planner.undo

        server.user = 'switch-ben'
        act(() => void tab.current.sync.run())
        await syncedAs(tab, 'switch-ben')

        expect(tab.current.planner.state).toMatchObject({ ...EMPTY_PLAN, owner: 'switch-ben' })
        expect(tab.current.settings).toMatchObject({ owner: 'switch-ben', ftp: 200, weight: 75 })
        act(() => tab.current.planner.undo())
        act(() => tab.current.planner.redo())
        act(() => annasUndo())
        expect(tab.current.planner.state).toMatchObject(EMPTY_PLAN)

        tab.close()
        tab = open()
        await syncedAs(tab, 'switch-ben')
        expect(tab.current.planner.state).toMatchObject(EMPTY_PLAN)
        expect(tab.current.settings).toMatchObject({ ftp: 200, weight: 75 })
        expect(server.riders.map(r => r.user)).not.toContain('switch-ben')

        server.user = 'switch-anna'
        act(() => void tab.current.sync.run())
        await syncedAs(tab, 'switch-anna')
        const annas = { strokes: [...DRAWN, [[15.2, 47]]], name: 'Annas Plan', tourId: 'annas', past: [] }
        expect(tab.current.planner.state).toMatchObject(annas)
        expect(tab.current.settings).toMatchObject({ ftp: 300, weight: 80 })

        tab.close()
        tab = open()
        expect(tab.current.planner.state).toMatchObject(annas)
    })

    it('writes the changes of a tab that still shows A only for A', async () => {
        storeAnna('tabs-anna')
        const server = syncServer('tabs-anna')
        const first = open()
        const second = open()
        await syncedAs(first, 'tabs-anna')
        await syncedAs(second, 'tabs-anna')

        server.user = 'tabs-ben'
        act(() => void first.current.sync.run())
        await syncedAs(first, 'tabs-ben')
        // the second tab does not know yet
        expect(second.current.planner.state.owner).toBe('tabs-anna')
        act(() => {
            second.current.planner.addStroke([[15.2, 47]])
            second.current.planner.setName('Annas neuer Name')
        })
        // the edit made it notice the change; the name was still waiting to be written
        expect(second.current.planner.state).toMatchObject({ ...EMPTY_PLAN, owner: 'tabs-ben' })
        expect(storedDraft('tabs-anna')).toMatchObject({ name: 'Annas neuer Name', strokes: [...DRAWN, [[15.2, 47]]] })
        expect(storedDraft('tabs-ben')).toBeNull()

        announce()
        await syncedAs(second, 'tabs-ben')
        expect(second.current.settings).toMatchObject({ ftp: 200, weight: 75 })

        // leaving both pages writes their drafts
        first.close()
        second.close()
        expect(storedDraft('tabs-ben')).toMatchObject({ strokes: [], name: '', tourId: null, route: null })
        expect(storedDraft('tabs-anna').name).toBe('Annas neuer Name')
    })

    it('does not save the plan of A as a tour of B', async () => {
        storeAnna('save-anna')
        const server = syncServer('save-anna')
        const tab = open()
        await syncedAs(tab, 'save-anna')
        const annasPlan = tab.current.planner.state

        signIn('save-ben')
        server.user = 'save-ben'
        expect(await act(async () => tab.current.save(annasPlan))).toBeNull()
        await syncedAs(tab, 'save-ben')
        // everything of B is loaded, only the plan is an old one
        expect(await act(async () => tab.current.save(annasPlan))).toBeNull()

        expect(await loadTours()).toEqual([])
    })

    it('ignores a route that is answered after the switch', async () => {
        storeAnna('late-anna', { route: null })
        const server = syncServer('late-anna')
        let answer!: (response: Response) => void
        server.route.mockImplementation(() => new Promise(resolve => (answer = resolve)))
        const tab = open()
        await until(() => expect(server.route).toHaveBeenCalledOnce())

        signIn('late-ben')
        server.user = 'late-ben'
        announce()
        const properties = {
            'track-length': '7600',
            'filtered ascend': '10',
            messages: [
                ['Distance', 'WayTags'],
                ['7600', 'highway=residential surface=asphalt'],
            ],
        }
        const geometry = { coordinates: route().coords }
        answer(new Response(JSON.stringify({ features: [{ properties, geometry }] })))
        await settle()

        expect(tab.current.planner.state).toMatchObject({ ...EMPTY_PLAN, owner: 'late-ben' })
        expect(storedDraft('late-ben')).toBeNull()
    })

    it('keeps the anonymous plan with its history for the first sign-in, but not for the second account', async () => {
        storeDraft({ name: 'Ohne Konto' })
        expect(localStorage.getItem('guest:draft')).not.toBeNull()
        const server = syncServer('')
        const tab = open()
        await until(() => expect(tab.current.sync.status.mode).toBe('ok'))
        act(() => tab.current.planner.addStroke([[15.2, 47]]))

        server.user = 'first'
        act(() => void tab.current.sync.run())
        await syncedAs(tab, 'first')
        expect(tab.current.planner.state).toMatchObject({ owner: 'first', epoch: 0, name: 'Ohne Konto' })
        expect(tab.current.planner.state.past).toHaveLength(1)
        expect(localStorage.getItem('guest:draft')).toBeNull()

        server.user = 'second'
        act(() => void tab.current.sync.run())
        await syncedAs(tab, 'second')
        expect(tab.current.planner.state).toMatchObject({ ...EMPTY_PLAN, owner: 'second' })
        expect(storedDraft('first').strokes).toHaveLength(3)
    })
})

it('uploads only the values of B when B edits one field in the app, and shows A the own ones again', async () => {
    signIn('app-ben')
    localStorage.setItem('first-sync-user', 'app-anna')
    await changeTours(() => [tour({ id: 'bens', name: 'Bens Tour' })])
    storeAnna('app-anna')
    // no automatic requests for closures and place names
    saveSettings({ ...loadSettings(), lookups: false })
    const server = syncServer('app-anna')
    location.hash = '#/strecke'
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    closing.push(() => {
        act(() => root.unmount())
        host.remove()
    })
    const title = () => host.querySelector('.detail h1')?.textContent
    const ftp = () => host.querySelector('label[for=ftp]')?.textContent
    const weight = () => host.querySelector<HTMLInputElement>('.weight input')
    const sync = () => act(() => void window.dispatchEvent(new Event('online')))

    act(() => root.render(<App />))
    await until(() => expect(server.riders.length).toBeGreaterThan(0))
    await until(() => expect(title()).toBe('Annas Plan'))
    expect([ftp(), weight()!.value]).toEqual(['300 W', '80'])

    server.user = 'app-ben'
    sync()
    await until(() => expect(loadSyncUser()).toBe('app-ben'))
    await until(() => expect(title()).toBeUndefined())
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Name der Tour"]')).toBeNull()

    location.hash = '#/tour/bens'
    await until(() => expect(title()).toBe('Bens Tour'))
    expect([ftp(), weight()!.value]).toEqual(['200 W', '75'])
    act(() => {
        const input = weight()!
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '62')
        input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    sync()
    const bens = () => server.riders.filter(r => r.user === 'app-ben').map(r => r.rider)
    await until(() => expect(bens().length).toBeGreaterThan(0))
    for (const rider of bens()) expect(rider).toMatchObject({ ftp: 200, weight: 62 })

    server.user = 'app-anna'
    location.hash = '#/strecke'
    sync()
    await until(() => expect(title()).toBe('Annas Plan'))
    expect([ftp(), weight()!.value]).toEqual(['300 W', '80'])
    await settle()
    for (const { user, rider } of server.riders)
        if (user === 'app-anna') expect(rider).toMatchObject({ ftp: 300, weight: 80, updatedAt: SINCE })
})

it.each(['', SINCE])('keeps unowned legacy data out of a different account with timestamp %j', async timestamp => {
    signIn('legacy-anna')
    signIn('legacy-ben')
    const legacy = {
        draft: JSON.stringify({ strokes: DRAWN, route: route(), name: 'Private' }),
        viewport: JSON.stringify({ center: [15, 47], zoom: 12 }),
        settings: JSON.stringify({ ftp: 321, weight: 84, theme: 'dark' }),
        'rider-updated-at': timestamp,
    }
    for (const [key, value] of Object.entries(legacy)) localStorage.setItem(key, value)
    const server = syncServer('legacy-ben')
    const tab = open()
    await syncedAs(tab, 'legacy-ben')
    expect(tab.current.planner.state).toMatchObject(EMPTY_PLAN)
    expect(loadViewport()).toBeNull()
    expect(server.riders).toEqual([])
    expect(await act(async () => tab.current.save(tab.current.planner.state))).toBeNull()
    expect(await loadTours()).toEqual([])
    saveSettings({ ...loadSettings(), weight: 60 })
    saveRiderUpdatedAt(SINCE)
    await act(async () => tab.current.sync.run())
    expect(server.riders).toEqual([{ user: 'legacy-ben', rider: { ftp: 200, weight: 60, updatedAt: SINCE } }])
    tab.close()
    for (const [key, value] of Object.entries(legacy)) expect(localStorage.getItem(key)).toBe(value)
})

it('never labels a draft with the account selected during the read', async () => {
    storeAnna('read-anna')
    syncServer('read-ben')
    const get = Storage.prototype.getItem
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
        const value = get.call(this, key)
        if (key === 'draft:read-anna') signIn('read-ben')
        return value
    })
    const tab = open()
    spy.mockRestore()
    await syncedAs(tab, 'read-ben')
    expect(tab.current.planner.state).toMatchObject({ ...EMPTY_PLAN, owner: 'read-ben' })
    tab.close()
    expect(storedDraft('read-ben')).toMatchObject({ strokes: [], name: '' })
})

it('leaves legacy data intact on quota failure and never overwrites an existing private draft', () => {
    storeAnna('quota')
    localStorage.setItem('draft', 'old')
    const put = Storage.prototype.setItem
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
        this: Storage,
        key: string,
        value: string,
    ) {
        if (key === 'draft:quota') throw new DOMException('full', 'QuotaExceededError')
        put.call(this, key, value)
    })
    saveSyncUser('quota')
    spy.mockRestore()
    expect(localStorage.getItem('draft')).toBe('old')
    saveSyncUser('quota')
    expect(storedDraft('quota').name).toBe('Annas Plan')
})

it('retries a failed guest copy without assigning it to the second account', () => {
    storeDraft()
    const put = Storage.prototype.setItem
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
        this: Storage,
        key: string,
        value: string,
    ) {
        if (key === 'draft:first') throw new DOMException('full', 'QuotaExceededError')
        put.call(this, key, value)
    })
    saveSyncUser('first')
    spy.mockRestore()
    expect(localStorage.getItem('guest:draft')).toContain('Annas Plan')
    saveSyncUser('second')
    expect(storedDraft('second')).toBeNull()
    saveSyncUser('first')
    expect(storedDraft('first').name).toBe('Annas Plan')
    expect(localStorage.getItem('guest:draft')).toBeNull()
})

it('discards the outgoing request if a different tab switches accounts while reading the rider', async () => {
    storeAnna('payload-anna')
    const server = syncServer('payload-anna')
    const tab = open()
    await syncedAs(tab, 'payload-anna')
    const stale = tab.current.planner
    const fetches = vi.spyOn(globalThis, 'fetch')
    const get = Storage.prototype.getItem
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
        const value = get.call(this, key)
        if (key === 'rider-updated-at:payload-anna') {
            signIn('payload-ben')
            server.user = 'payload-ben'
        }
        return value
    })
    await act(async () => tab.current.sync.run())
    spy.mockRestore()
    await syncedAs(tab, 'payload-ben')
    act(() => stale.setName('Old title'))
    expect(tab.current.planner.state).toMatchObject(EMPTY_PLAN)
    expect(fetches).toHaveBeenCalledTimes(1)
    const request = fetches.mock.calls[0][1]!
    expect(request.headers).toMatchObject({ 'X-Sync-Expect': 'payload-ben' })
    expect(JSON.parse(String(request.body))).not.toHaveProperty('rider')
    fetches.mockRestore()
})
