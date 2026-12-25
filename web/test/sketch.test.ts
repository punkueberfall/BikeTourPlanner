import { describe, expect, it } from 'vitest'
import type { Point2 } from '../src/lib/routing'
import { fidelityToParams, joinStrokes, planSketch, type Stroke } from '../src/lib/sketch'

const stroke: Stroke = [
    [15.4395, 47.0707],
    [15.48, 47.062],
    [15.53, 47.058],
    [15.58, 47.07],
    [15.63, 47.085],
]
const tap = (lon: number, lat: number): Stroke => [[lon, lat]]

describe('fidelityToParams', () => {
    it('gets stricter with fidelity and clamps', () => {
        const [loose, strict] = [fidelityToParams(0), fidelityToParams(100)]
        expect(strict.corridorMeters).toBeLessThan(loose.corridorMeters)
        expect(strict.outsidePenalty).toBeLessThan(loose.outsidePenalty)
        expect(strict.waypointCount).toBeGreaterThan(loose.waypointCount)
        expect(fidelityToParams(-50)).toEqual(loose)
        expect(fidelityToParams(999)).toEqual(strict)
    })
})

describe('planSketch', () => {
    it('needs two points', () => {
        expect(planSketch([], 50, 'tour')).toBeNull()
        expect(planSketch([tap(15, 47)], 50, 'tour')).toBeNull()
        expect(planSketch([tap(15, 47), tap(15, 47)], 50, 'tour')).toBeNull()
    })
    it('visits tapped places exactly, without a corridor', () => {
        const plan = planSketch([tap(15.4, 47), tap(15.5, 47.1)], 50, 'gravel')
        expect(plan).toMatchObject({ flexible: false, typeId: 'gravel' })
        expect(plan!.points).toEqual([[15.4, 47], [15.5, 47.1]] satisfies Point2[])
        expect(plan!.corridor).toBeUndefined()
    })
    it('samples a freehand line inside a corridor and keeps its ends', () => {
        const plan = planSketch([stroke], 60, 'tour')!
        expect(plan.points[0]).toEqual(stroke[0])
        expect(plan.points[plan.points.length - 1]).toEqual(stroke[4])
        expect(plan.points).toHaveLength(fidelityToParams(60).waypointCount)
        expect(plan.corridor!.area.geometry.type).toMatch(/Polygon/)
        expect(plan.corridor!.area.id).toBe('corridor')
    })
})

it('closes a loop when the ends nearly meet, but not a short open line', () => {
    const circle: Stroke = Array.from({ length: 40 }, (_, i) => {
        const a = (i / 40) * 2 * Math.PI
        return [15.44 + 0.03 * Math.cos(a), 47.07 + 0.02 * Math.sin(a)]
    })
    circle.push([15.4699, 47.0701])
    const closed = joinStrokes([circle])
    expect(closed[closed.length - 1]).toEqual(closed[0])
    expect(joinStrokes([stroke])).toEqual(stroke)
})
