import { describe, expect, it } from 'vitest'
import { buildProfile, findClimbs, minMax, rideTimes, speedAt } from '../src/lib/profile'
import { line } from './helpers'

const ramp = (from: number, to: number, n: number) =>
    Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 1)) / n)

describe('findClimbs', () => {
    it('finds two climbs separated by a descent and skips the flat run-up', () => {
        const e = [...Array(30).fill(400), ...ramp(400, 700, 50), ...ramp(700, 450, 40), ...ramp(450, 600, 30)]
        const climbs = findClimbs(buildProfile(line(e)))
        expect(climbs).toHaveLength(2)
        expect(climbs[0].gain).toBeGreaterThan(280)
        expect(climbs[0].grade).toBeGreaterThan(5)
        expect(climbs[0].grade).toBeLessThan(7)
        expect(climbs[0].length).toBeLessThan(6000)
        expect(climbs[1].gain).toBeGreaterThan(130)
    })
    it('treats a small dip as part of the climb', () => {
        const e = [...ramp(400, 600, 30), ...ramp(600, 592, 3), ...ramp(592, 800, 30)]
        expect(findClimbs(buildProfile(line(e)))).toHaveLength(1)
    })
    it('cuts off a flat end instead of losing the climb', () => {
        const [climb, ...others] = findClimbs(buildProfile(line([...ramp(400, 470, 10), ...ramp(470, 495, 50)])))
        expect(others).toEqual([])
        expect(climb.grade).toBeGreaterThan(5)
        expect(climb.length).toBeLessThan(1500)
    })
    it('ignores flat and rolling terrain', () => {
        const e = Array.from({ length: 200 }, (_, i) => 400 + 10 * Math.sin(i / 8))
        expect(findClimbs(buildProfile(line(e)))).toEqual([])
    })
})

describe('analysis resolution', () => {
    // 60 m over 500 m, starting at km 2; line() has one point per 100 m
    const climbIn = (km: number) => {
        const e = [...Array(21).fill(400), ...ramp(400, 460, 5), ...Array(km * 10 - 25).fill(460)]
        const profile = buildProfile(line(e))
        const climbs = findClimbs(profile)
        expect(climbs).toHaveLength(1)
        const [{ from, to, gain }] = climbs
        return { gain, start: from * profile.step, end: to * profile.step }
    }
    it('finds the same climb in 5, 60 and 150 km tracks', () => {
        const short = climbIn(5)
        expect(short.gain).toBeGreaterThan(55)
        for (const long of [climbIn(60), climbIn(150)]) {
            expect(Math.abs(long.gain - short.gain)).toBeLessThan(2)
            expect(Math.abs(long.start - short.start)).toBeLessThan(50)
            expect(Math.abs(long.end - short.end)).toBeLessThan(50)
        }
    })
})

describe('riding time', () => {
    const rider = { ftp: 230, weight: 75 }
    it('gives plausible speeds', () => {
        expect(speedAt(200, 0, 85, 0.005) * 3.6).toBeGreaterThan(30)
        expect(speedAt(200, 0, 85, 0.005) * 3.6).toBeLessThan(38)
        expect(speedAt(200, 0.08, 85, 0.005) * 3.6).toBeGreaterThan(8)
        expect(speedAt(200, 0.08, 85, 0.005) * 3.6).toBeLessThan(12)
        expect(speedAt(80, -0.15, 85, 0.005)).toBeLessThanOrEqual(13)
    })
    it('grows steadily and shrinks with more power', () => {
        const p = buildProfile(line(ramp(400, 800, 100)))
        const slow = rideTimes(p, rider, 0.7, 0.005)
        const fast = rideTimes(p, { ...rider, ftp: 280 }, 0.7, 0.005)
        expect(slow.every((t, i) => i === 0 || t > slow[i - 1])).toBe(true)
        expect(fast.at(-1)!).toBeLessThan(slow.at(-1)!)
    })
    it('survives a track without length', () => {
        const p = buildProfile([
            [15, 47, 400],
            [15, 47, 400],
        ])
        expect(rideTimes(p, rider, 0.7, 0.005).at(-1)).toBe(0)
        expect(findClimbs(p)).toEqual([])
    })
})

it('stretches the profile to the length the router reports', () => {
    const p = buildProfile(line([400, 410, 420, 430]), 303)
    expect(p.step * (p.elevation.length - 1)).toBeCloseTo(303)
})

it('handles 150k-point arrays without stack overflow and models headwind vs tailwind', () => {
    const big = new Float64Array(150_000)
    big[0] = -12
    big[149_999] = 2850
    expect(minMax(big)).toEqual([-12, 2850])

    const flat = buildProfile(line(Array(40).fill(400)))
    const rider = { ftp: 220, weight: 75 }
    const calm = rideTimes(flat, rider, 0.7, 0.005).at(-1)!
    // line() goes due East (90°); wind FROM 90° is pure headwind, FROM 270° is pure tailwind
    const head = rideTimes(flat, rider, 0.7, 0.005, { speedMs: 6, fromDeg: 90, tempC: 15 }).at(-1)!
    const tail = rideTimes(flat, rider, 0.7, 0.005, { speedMs: 6, fromDeg: 270, tempC: 15 }).at(-1)!
    expect(head).toBeGreaterThan(calm * 1.1)
    expect(tail).toBeLessThan(calm * 0.9)
})
