import { describe, expect, it } from 'vitest'
import { buildDemoRoute } from '../src/lib/demo'
import { buildDemoTours } from '../src/lib/demoTours'
import { isTour } from '../src/lib/store'

describe('static demo data', () => {
    it('builds valid tours passing isTour() with realistic Styrian geometry and ride history', () => {
        const tours = buildDemoTours()
        expect(tours).toHaveLength(3)
        for (const tour of tours) {
            expect(isTour(tour), `demo tour ${tour.id} must satisfy isTour`).toBe(true)
            expect(tour.route.distance).toBeGreaterThan(25_000)
            expect(tour.route.ascend).toBeGreaterThan(100)
            expect(tour.route.coords.length).toBeGreaterThan(40)
            expect(tour.rides.length).toBeGreaterThanOrEqual(3)
            expect(tour.route.sections?.at(-1)?.[0]).toBe(1)
        }
    })

    it('builds a valid offline preview route for user-drawn points', () => {
        const route = buildDemoRoute(
            [
                [15.4386, 47.0707],
                [15.4892, 47.1815],
                [15.4055, 47.2138],
            ],
            'gravel',
        )
        expect(route.distance).toBeGreaterThan(10_000)
        expect(route.ascend).toBeGreaterThan(0)
        expect(route.coords.length).toBeGreaterThan(15)
        expect(route.facts?.unpaved).toBeGreaterThan(0.3)
    })
})
