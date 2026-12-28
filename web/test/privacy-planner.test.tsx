// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearClosureCache } from '../src/lib/closures'
import { clearPlaceCache } from '../src/lib/places'
import { loadSettings } from '../src/lib/store'
import type { Planner as PlannerApi } from '../src/usePlanner'
import Planner from '../src/ui/Planner'
import RouteDetail from '../src/ui/RouteDetail'
import { line, route } from './helpers'

vi.mock('../src/ui/MapView', () => ({ default: () => null }))

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const EXTERNAL = /open-meteo|overpass|\/api\/(osm-)?closures|photon\.komoot\.io\/reverse/
// highest (first) point of the route is at latitude 47.0000, the pass is elsewhere
const ROUTE = route({ coords: line(Array(8).fill(400)) })
const PASS = 'latitude=47.1234'
const SNOW = { current: { temperature_2m: -3, snow_depth: 0.2 } }

let host: HTMLDivElement
let root: Root
let hold: boolean
let requests: { url: string; signal?: AbortSignal; answer: () => void }[]

const external = () => requests.filter(r => EXTERNAL.test(r.url))
const sleep = (ms: number) => act(() => new Promise<void>(r => setTimeout(r, ms)))
/** React renders only when act() ends, so poll in short acts instead of waiting inside one. */
async function until(done: () => boolean) {
    for (let i = 0; i < 100 && !done(); i++) await sleep(20)
    expect(done()).toBe(true)
}
const answerAll = () =>
    act(async () => {
        for (const r of external()) r.answer()
    })
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    hold = false
    requests = []
    localStorage.clear()
    clearClosureCache()
    clearPlaceCache()
    vi.stubGlobal(
        'ResizeObserver',
        class {
            observe() {}
            disconnect() {}
            unobserve() {}
        },
    )
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
        const url = String(input)
        const signal = init?.signal ?? undefined
        // like the real fetch: nothing leaves the device once the signal is aborted
        if (signal?.aborted) return Promise.reject(signal.reason)
        const body = url.includes('photon.komoot.io/api')
            ? {
                  features: [
                      {
                          geometry: { coordinates: [15.4321, 47.1234] },
                          properties: { name: 'Testsattel', osm_value: 'saddle' },
                      },
                  ],
              }
            : url.includes('open-meteo')
              ? SNOW
              : {}
        // held requests deliberately ignore the abort, so that late answers can be tested
        return new Promise<Response>(resolve => {
            const answer = () => resolve(json(body))
            requests.push({ url, signal, answer })
            if (!hold || !EXTERNAL.test(url)) answer()
        })
    })
})

afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
})

const planner = (withRoute: boolean) =>
    ({
        state: {
            typeId: 'tour',
            ways: 'quiet',
            route: withRoute ? ROUTE : null,
            strokes: [],
            past: [],
            future: [],
            fidelity: 50,
            fit: 0,
            routing: false,
            error: '',
            offline: false,
            name: '',
        },
    }) as unknown as PlannerApi

async function plan(api: PlannerApi, lookups: boolean) {
    await act(async () => {
        root.render(
            <Planner
                planner={api}
                settings={{ ...loadSettings(), lookups }}
                onSettings={() => {}}
                dark={false}
                isSaved={false}
                onSave={() => {}}
                notify={() => {}}
            />,
        )
    })
}

async function pickPass() {
    const input = host.querySelector<HTMLInputElement>('.place-input input')!
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    act(() => {
        set.call(input, 'Testsattel')
        input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const result = () => host.querySelector<HTMLButtonElement>('.place-results button')
    await until(() => !!result())
    await act(async () => result()!.click())
}

describe('planner lookups', () => {
    it('checks nothing for a planned route when disabled and says so', async () => {
        await plan(planner(true), false)
        await sleep(500)
        expect(external()).toEqual([])
        expect(host.textContent).toContain('Sperren nicht geprüft')
        expect(host.querySelector('.figures')).not.toBeNull()
    })

    it('searches for a picked pass but does not check it when disabled', async () => {
        await plan(planner(false), false)
        await pickPass()
        await sleep(50)
        expect(external()).toEqual([])
        expect(host.textContent).toContain('Sperren nicht geprüft')
    })

    it('checks a picked pass while there is no route', async () => {
        await plan(planner(false), true)
        await pickPass()
        await until(() => external().some(r => r.url.includes(PASS)))
    })

    it('checks only the highest route point when a pass is picked and a route exists', async () => {
        await plan(planner(true), true)
        await pickPass()
        await sleep(600)
        expect(external().some(r => r.url.includes('latitude=47.0000'))).toBe(true)
        expect(external().some(r => r.url.includes(PASS))).toBe(false)
    })

    it.each([
        ['route', true],
        ['pass', false],
    ])('drops a running %s check when disabled and checks again when enabled', async (_, withRoute) => {
        const api = planner(withRoute)
        hold = true
        await plan(api, true)
        if (!withRoute) await pickPass()
        await until(() => external().length > 0)

        await plan(api, false)
        const sent = external().length
        expect(external().every(r => r.signal?.aborted)).toBe(true)
        await answerAll()
        await sleep(50)
        expect(external().length).toBe(sent)
        expect(host.textContent).not.toContain('Schnee am höchsten Punkt')
        expect(host.textContent).toContain('Sperren nicht geprüft')

        hold = false
        await plan(api, true)
        await until(() => host.textContent!.includes('Schnee am höchsten Punkt'))
        expect(host.textContent).not.toContain('Sperren nicht geprüft')
    })
})

describe('route detail lookups', () => {
    it('stops running lookups when disabled and ignores late answers', async () => {
        const open = (lookups: boolean) =>
            act(async () => {
                root.render(
                    <RouteDetail
                        name="Testrunde"
                        typeId="tour"
                        route={ROUTE}
                        back="#/"
                        settings={{ ...loadSettings(), lookups }}
                        onSettings={() => {}}
                        notify={() => {}}
                    />,
                )
            })
        hold = true
        await open(true)
        const sent = external().length
        expect(sent).toBeGreaterThan(0)

        await open(false)
        expect(external().every(r => r.signal?.aborted)).toBe(true)
        await answerAll()
        await sleep(50)
        expect(external().length).toBe(sent)
        expect(host.textContent).not.toContain('Schnee am höchsten Punkt')
        expect(host.textContent).toContain('wurden nicht geprüft')
    })
})
