// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { parseBackup, toBackup } from '../src/lib/store'
import { usePlanner, type Planner } from '../src/usePlanner'
import { tour } from './helpers'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const malformed = tour({ id: 'bad', strokes: [[], [[15, 47]]] })

/** Mounts the planner like a page load; `close` flushes the draft like leaving the page. */
function open() {
    const root = createRoot(document.createElement('div'))
    let planner!: Planner
    function Probe() {
        planner = usePlanner()
        return null
    }
    act(() => root.render(<Probe />))
    return {
        get state() {
            return planner.state
        },
        showTour: (t = malformed) => act(() => planner.showTour(t)),
        close() {
            window.dispatchEvent(new Event('pagehide'))
            act(() => root.unmount())
        },
    }
}

afterEach(() => localStorage.clear())

describe('empty strokes', () => {
    it('are dropped from a backup, keeping single taps and the other tours', () => {
        const [bad, good] = parseBackup(toBackup([malformed, tour()]))
        expect(bad.strokes).toEqual([[[15, 47]]])
        expect(good).toEqual(tour())
    })
    it('are dropped when a stored tour is opened, also after a reload', () => {
        const first = open()
        first.showTour()
        expect(first.state.strokes).toEqual([[[15, 47]]])
        first.close()
        const second = open()
        expect(second.state).toMatchObject({ tourId: 'bad', strokes: [[[15, 47]]] })
        second.close()
    })
    it('are removed from an invalid draft without losing the rest of it', () => {
        const { strokes, route, name } = malformed
        localStorage.setItem('guest:draft', JSON.stringify({ strokes, route, name, tourId: 'bad' }))
        const page = open()
        expect(page.state).toMatchObject({ strokes: [[[15, 47]]], route, name, tourId: 'bad' })
        page.close()
        expect(JSON.parse(localStorage.getItem('guest:draft')!).strokes).toEqual([[[15, 47]]])
    })
})
