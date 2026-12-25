import { metres, type Point3 } from './routing'

/** Elevation resampled to even steps, the basis for the chart, climbs and riding time. */
export interface Profile {
    /** metres between samples */
    step: number
    elevation: number[]
    /** [lon, lat] per sample */
    position: [number, number][]
}

export interface Climb {
    /** sample indices */
    from: number
    to: number
    gain: number
    /** metres */
    length: number
    /** percent */
    grade: number
}

export interface Rider {
    ftp: number
    weight: number
}

/** `distance` is the router's length; its simplified geometry measures about 1 % less. */
export function buildProfile(coords: Point3[], distance?: number): Profile {
    const cumulative = [0]
    for (let i = 1; i < coords.length; i++) cumulative.push(cumulative[i - 1] + metres(coords[i - 1], coords[i]))
    const total = cumulative[cumulative.length - 1]
    const count = Math.max(2, Math.min(600, Math.ceil(total / 20)))
    const spacing = total / (count - 1)
    const step = (distance ?? total) / (count - 1)
    const raw: number[] = []
    const position: [number, number][] = []
    let k = 0
    for (let i = 0; i < count; i++) {
        const d = i * spacing
        while (k < coords.length - 2 && cumulative[k + 1] < d) k++
        const span = cumulative[k + 1] - cumulative[k]
        const t = span > 0 ? Math.min(1, (d - cumulative[k]) / span) : 0
        const mix = (axis: 0 | 1 | 2) => coords[k][axis] + (coords[k + 1][axis] - coords[k][axis]) * t
        raw.push(mix(2))
        position.push([mix(0), mix(1)])
    }
    // SRTM is noisy: average over about 100 m either side
    const reach = Math.max(1, Math.min(5, Math.round(100 / step)))
    const elevation = raw.map((_, i) => {
        const window = raw.slice(Math.max(0, i - reach), i + reach + 1)
        return window.reduce((a, b) => a + b, 0) / window.length
    })
    return { step, elevation, position }
}

/** Climbs with at least 50 m gain and 3 % on average. Small dips do not end a climb. */
export function findClimbs({ step, elevation: e }: Profile): Climb[] {
    const climbs: Climb[] = []
    const ahead = Math.max(1, Math.round(300 / step))
    let low = 0
    let high = 0
    const close = () => {
        // skip a flat run-up: the climb starts where the next 300 m rise by at least 1.5 %
        let from = low
        while (from < high - ahead && (e[from + ahead] - e[from]) / (ahead * step) < 0.015) from++
        const gain = e[high] - e[from]
        const length = (high - from) * step
        const grade = (gain / length) * 100
        if (gain >= 50 && grade >= 3) climbs.push({ from, to: high, gain, length, grade })
    }
    for (let i = 1; i < e.length; i++) {
        if (e[i] > e[high]) high = i
        const dropped = e[high] - e[i] > Math.max(15, (e[high] - e[low]) * 0.15)
        const stalled = (i - high) * step > 1200
        if (high > low && (dropped || stalled)) {
            close()
            low = high = i
        } else if (e[i] <= e[low]) low = high = i
    }
    if (high > low) close()
    return climbs
}

const GRAVITY = 9.81
const BIKE_KG = 10
const DRAG = 0.5 * 1.2 * 0.34
const DRIVETRAIN = 0.97
/** m/s; nobody pedals down an unknown road faster than this on average */
const MAX_SPEED = 13

/** Speed in m/s at which the power is used up by gravity, rolling and air resistance. */
export function speedAt(power: number, grade: number, mass: number, crr: number): number {
    const slope = mass * GRAVITY * (grade + crr)
    let lo = 0.5
    let hi = 25
    for (let i = 0; i < 30; i++) {
        const v = (lo + hi) / 2
        if ((slope + DRAG * v * v) * v < power * DRIVETRAIN) lo = v
        else hi = v
    }
    return Math.min(lo, MAX_SPEED)
}

/** Seconds since the start at every sample, without breaks. */
export function rideTimes(profile: Profile, rider: Rider, effort: number, crr: number): number[] {
    const { step, elevation: e } = profile
    const times = [0]
    for (let i = 1; i < e.length; i++) {
        const grade = step > 0 ? (e[i] - e[i - 1]) / step : 0
        // riders push uphill, cruise on the flat and coast downhill
        const share = grade > 0.015 ? effort : grade > -0.01 ? effort * 0.9 : effort * 0.4
        times.push(times[i - 1] + step / speedAt(rider.ftp * share, grade, rider.weight + BIKE_KG, crr))
    }
    return times
}
