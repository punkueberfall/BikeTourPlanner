// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../src/App'
import type { Point2, Point3 } from '../src/lib/routing'
import { changeTours, loadSettings, privateKey, saveSettings } from '../src/lib/store'
import { usePlanner, type Planner } from '../src/usePlanner'
import { route, tour } from './helpers'

vi.hoisted(() => {
    // App reads the colour scheme on import.
    globalThis.matchMedia = (() => ({
        matches: false,
        addEventListener() {},
        removeEventListener() {},
    })) as unknown as typeof matchMedia
})
vi.mock('virtual:pwa-register/react', () => ({
    useRegisterSW: () => ({ needRefresh: [false], updateServiceWorker() {} }),
}))
vi.mock('../src/ui/MapView', () => ({
    default: ({ onMovePoint }: { onMovePoint: (index: number, to: Point2) => void }) => (
        <button type="button" onClick={() => onMovePoint(1, [15.2, 47])}>
            Wegpunkt verschieben
        </button>
    ),
}))

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const ORIGINAL: Point3[] = [
    [15, 47, 400],
    [15.1, 47, 410],
]
const UPDATED: Point3[] = [
    [15, 47, 400],
    [15.15, 47.01, 421],
    [15.2, 47, 415],
]
const IMPORTED: Point3[] = [
    [13, 48, 390],
    [13.05, 48.01, 405],
    [13.1, 48, 400],
]
const DRAWN = [[[15, 47]], [[15.1, 47]]]

let host: HTMLDivElement
let root: Root

beforeEach(() => {
    localStorage.clear()
    history.replaceState(null, '', '#/')
    vi.stubGlobal('scrollTo', () => {})
    vi.stubGlobal(
        'ResizeObserver',
        class {
            observe() {}
            disconnect() {}
            unobserve() {}
        },
    )
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
})

afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const ready = () => new Response(null, { status: 404 })
const unavailable = () => new Response(null, { status: 503 })

function routed(coordinates: Point3[]) {
    const properties = {
        'track-length': '15200',
        'filtered ascend': '21',
        messages: [
            ['Distance', 'WayTags'],
            ['15200', 'highway=residential surface=asphalt'],
        ],
    }
    return Response.json({ features: [{ properties, geometry: { coordinates } }] })
}

function mountDraft() {
    localStorage.setItem(privateKey('draft'), JSON.stringify({ strokes: DRAWN }))
    const result = {} as { current: Planner }
    function Harness() {
        result.current = usePlanner()
        return null
    }
    act(() => root.render(<Harness />))
    return result
}

describe('planner recovery', () => {
    it('lets a twelve-second route request finish across readiness intervals', async () => {
        vi.useFakeTimers()
        const routeRequest = vi
            .fn(
                (_init: RequestInit) =>
                    new Promise<Response>(resolve => setTimeout(() => resolve(routed(ORIGINAL)), 12_000)),
            )
            .mockImplementationOnce(async () => unavailable())
        const probe = vi.fn(async () => ready())
        vi.stubGlobal('fetch', (_url: string, init: RequestInit) =>
            init.method === 'POST' ? routeRequest(init) : probe(),
        )

        const planner = mountDraft()
        await advance(100)
        expect(planner.current.state.offline).toBe(true)
        await advance(5100)
        expect(planner.current.state.routing).toBe(true)
        act(planner.current.retry)
        await advance(11_000)
        expect(routeRequest).toHaveBeenCalledTimes(2)
        expect(probe).toHaveBeenCalledOnce()
        expect(routeRequest.mock.calls[1][0].signal?.aborted).toBe(false)
        expect(planner.current.state.route).toBeNull()

        await advance(1000)
        expect(planner.current.state).toMatchObject({ route: { coords: ORIGINAL }, offline: false, routing: false })
    })

    it.each(['probe', 'route'] as const)('keeps an imported track when a pending %s finishes late', async pending => {
        vi.useFakeTimers()
        const late = Promise.withResolvers<Response>()
        const routeRequest = vi
            .fn((_init: RequestInit) => late.promise)
            .mockImplementationOnce(async () => unavailable())
        const probe = vi.fn(() => (pending === 'probe' ? late.promise : Promise.resolve(ready())))
        vi.stubGlobal('fetch', (_url: string, init: RequestInit) =>
            init.method === 'POST' ? routeRequest(init) : probe(),
        )

        const planner = mountDraft()
        await advance(100)
        expect(planner.current.state.offline).toBe(true)
        await advance(5100)
        expect(probe).toHaveBeenCalledOnce()
        expect(routeRequest).toHaveBeenCalledTimes(pending === 'probe' ? 1 : 2)

        const saved = tour({
            id: 'imported',
            strokes: [IMPORTED.map(([lon, lat]) => [lon, lat])],
            route: route({ coords: IMPORTED }),
        })
        act(() => planner.current.showTour(saved))
        if (pending === 'route') expect(routeRequest.mock.calls[1][0].signal?.aborted).toBe(true)
        late.resolve(pending === 'probe' ? ready() : routed(ORIGINAL))
        await advance(15_000)

        expect(planner.current.state).toMatchObject({
            tourId: saved.id,
            route: saved.route,
            offline: false,
            routing: false,
        })
        expect(probe).toHaveBeenCalledOnce()
        expect(routeRequest).toHaveBeenCalledTimes(pending === 'probe' ? 1 : 2)
    })

    it('ignores a readiness response for an earlier edit even if the new plan is still offline', async () => {
        vi.useFakeTimers()
        const late = Promise.withResolvers<Response>()
        const routeRequest = vi.fn(async () => unavailable())
        const probe = vi.fn(async () => ready()).mockImplementationOnce(() => late.promise)
        vi.stubGlobal('fetch', (_url: string, init: RequestInit) => (init.method === 'POST' ? routeRequest() : probe()))

        const planner = mountDraft()
        await advance(100)
        await advance(5100)
        expect(probe).toHaveBeenCalledOnce()

        act(() => planner.current.movePoint(1, [15.2, 47]))
        await advance(100)
        expect(routeRequest).toHaveBeenCalledTimes(2)
        expect(planner.current.state.offline).toBe(true)

        late.resolve(ready())
        await advance(100)
        expect(routeRequest).toHaveBeenCalledTimes(2)

        routeRequest.mockImplementation(async () => routed(UPDATED))
        await advance(5000)
        expect(routeRequest).toHaveBeenCalledTimes(3)
        expect(planner.current.state.route?.coords).toEqual(UPDATED)
    })
})

const button = (label: string) =>
    Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent?.trim() === label)

const navigate = (hash: string) =>
    act(() => {
        history.replaceState(null, '', hash)
        window.dispatchEvent(new HashChangeEvent('hashchange'))
    })

it('exports through the planner and detail only when their geometry is current', async () => {
    const saved = tour({ id: 'offline-import', name: 'Gespeicherte Tour', route: route({ coords: IMPORTED }) })
    await changeTours(() => [saved])
    saveSettings({ ...loadSettings(), lookups: false })
    localStorage.setItem(privateKey('draft'), JSON.stringify({ strokes: DRAWN, route: route({ coords: ORIGINAL }) }))

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const delayed = Promise.withResolvers<Response>()
    const routeRequest = vi
        .fn(async (_init: RequestInit) => routed(UPDATED))
        .mockImplementationOnce(() => delayed.promise)
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        if (url !== '/brouter') return unavailable()
        return init.method === 'POST' ? routeRequest(init) : ready()
    })
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:test')
    vi.stubGlobal(
        'URL',
        class extends URL {
            static createObjectURL = createObjectURL
            static revokeObjectURL() {}
        },
    )
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    async function exportedPoints() {
        expect(button('GPX')).toBeDefined()
        act(() => button('GPX')!.click())
        const [blob] = createObjectURL.mock.lastCall!
        const gpx = new DOMParser().parseFromString(await blob.text(), 'application/xml')
        return Array.from(gpx.getElementsByTagName('trkpt'), point => [
            Number(point.getAttribute('lon')),
            Number(point.getAttribute('lat')),
            Number(point.getElementsByTagName('ele')[0].textContent),
        ])
    }

    await act(async () => root.render(<App />))
    await vi.waitFor(() => expect(button('Wegpunkt verschieben')).toBeDefined())
    expect(await exportedPoints()).toEqual(ORIGINAL)

    act(() => button('Wegpunkt verschieben')!.click())
    expect(button('GPX')).toBeUndefined()
    expect(host.querySelector('.result')).toBeNull()
    expect(JSON.parse(localStorage.getItem(privateKey('draft'))!).route).toBeNull()
    navigate('#/strecke')
    await advance(100)
    expect(routeRequest).toHaveBeenCalledOnce()
    expect(host.textContent).toContain('Strecke wird berechnet …')
    expect(button('GPX')).toBeUndefined()

    delayed.resolve(unavailable())
    await advance(100)
    expect(host.textContent).toContain('Der Routing-Server ist nicht erreichbar.')
    expect(button('GPX')).toBeUndefined()

    navigate('#/tour/offline-import')
    await vi.waitFor(() => expect(host.textContent).toContain(saved.name))
    expect(await exportedPoints()).toEqual(IMPORTED)

    navigate('#/strecke')
    await advance(5100)
    expect(routeRequest).toHaveBeenCalledTimes(2)
    const request = new URLSearchParams(String(routeRequest.mock.calls[1][0].body))
    expect(request.get('lonlats')).toBe('15.000000,47.000000|15.200000,47.000000')
    expect(await exportedPoints()).toEqual(UPDATED)
    navigate('#/')
    expect(await exportedPoints()).toEqual(UPDATED)
})
