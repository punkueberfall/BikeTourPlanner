// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearClosureCache } from '../src/lib/closures'
import { clearPlaceCache } from '../src/lib/places'
import { loadSettings, saveSettings, type Settings } from '../src/lib/store'
import RouteDetail from '../src/ui/RouteDetail'
import { line, route } from './helpers'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root
const urls: string[] = []

beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    urls.length = 0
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
    vi.stubGlobal('fetch', async (url: string) => {
        urls.push(String(url))
        return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    })
})

afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
})

const open = (settings: Settings) =>
    act(async () => {
        root.render(
            <RouteDetail
                name="Testrunde"
                typeId="tour"
                // 700 m one way, so that the destination is looked up too
                route={route({ coords: line(Array(8).fill(400)) })}
                back="#/"
                settings={settings}
                onSettings={() => {}}
                notify={() => {}}
            />,
        )
    })

describe('automatic external lookups', () => {
    it('are on for a fresh profile and stay off once disabled', () => {
        expect(loadSettings().lookups).toBe(true)
        saveSettings({ ...loadSettings(), lookups: false })
        expect(loadSettings().lookups).toBe(false)
    })

    it('send nothing when disabled and say that nothing was checked', async () => {
        await open({ ...loadSettings(), lookups: false })
        expect(urls).toEqual([])
        expect(host.textContent).toContain('wurden nicht geprüft')
        expect(host.textContent).toContain('Testrunde')
        expect(host.querySelector('.figures')).not.toBeNull()
    })

    it('send requests when enabled', async () => {
        await open(loadSettings())
        for (const provider of ['photon.komoot.io', 'api.open-meteo.com', '/api/closures', '/api/osm-closures'])
            await vi.waitFor(() => expect(urls.some(u => u.includes(provider))).toBe(true))
        expect(host.textContent).not.toContain('Automatische Abfragen sind aus')
    })
})
