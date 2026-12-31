import { metres, wrapLongitude, type Point3, type Walk } from './routing'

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

export interface WindConditions {
    /** m/s */
    speedMs: number
    /** meteorological direction the wind blows FROM, degrees clockwise from North */
    fromDeg: number
    /** optional ambient temperature in °C for air density */
    tempC?: number
}

/** Stack-safe minimum and maximum over arbitrarily large arrays (avoids Math.min(...arr) stack overflow). */
export function minMax(values: ArrayLike<number>): [min: number, max: number] {
    let min = Infinity
    let max = -Infinity
    for (let i = 0; i < values.length; i++) {
        const v = values[i]
        if (v < min) min = v
        if (v > max) max = v
    }
    return [min, max]
}

/** `distance` is the router's length; its simplified geometry measures about 1 % less. */
export function buildProfile(coords: Point3[], distance?: number): Profile {
    const cumulative = [0]
    for (let i = 1; i < coords.length; i++) cumulative.push(cumulative[i - 1] + metres(coords[i - 1], coords[i]))
    const total = cumulative[cumulative.length - 1]
    // analysis resolution, independent of the route length; the chart thins the samples itself
    // Keep 20 m samples for up to 2,000 km. A damaged track can jump continents.
    const count = Math.min(100_000, Math.max(2, Math.ceil(total / 20)))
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
        const lon = coords[k][0]
        position.push([wrapLongitude(lon + wrapLongitude(coords[k + 1][0] - lon) * t), mix(1)])
    }
    // SRTM is noisy: average over about 100 m either side
    const reach = Math.max(1, Math.round(100 / Math.max(step, spacing, 1)))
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
        // and it ends where the last 300 m still do
        let to = high
        while (to > from + ahead && (e[to] - e[to - ahead]) / (ahead * step) < 0.015) to--
        const gain = e[to] - e[from]
        const length = (to - from) * step
        const grade = (gain / length) * 100
        if (gain >= 50 && grade >= 3) climbs.push({ from, to, gain, length, grade })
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
const CDA = 0.34
const RHO_STD = 1.2
const DRIVETRAIN = 0.97
/** m/s; nobody pedals down an unknown road faster than this on average */
const MAX_SPEED = 13
const RAD = Math.PI / 180

function airDensity(tempC?: number): number {
    if (tempC === undefined || !Number.isFinite(tempC)) return RHO_STD
    return RHO_STD * (293.15 / Math.max(230, tempC + 273.15))
}

/**
 * Speed in m/s at which the power is used up by gravity, rolling and air resistance.
 * `headwindMs` is positive for headwind and negative for tailwind.
 */
export function speedAt(
    power: number,
    grade: number,
    mass: number,
    crr: number,
    headwindMs = 0,
    tempC?: number,
): number {
    const slope = mass * GRAVITY * (grade + crr)
    const drag = 0.5 * airDensity(tempC) * CDA
    let lo = 0.5
    let hi = 25
    for (let i = 0; i < 30; i++) {
        const v = (lo + hi) / 2
        const vAir = v + headwindMs
        if ((slope + drag * vAir * Math.abs(vAir)) * v < power * DRIVETRAIN) lo = v
        else hi = v
    }
    return Math.min(lo, MAX_SPEED)
}

function segmentBearingDeg(a: [number, number], b: [number, number]): number {
    const dx = (b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * RAD)
    const dy = b[1] - a[1]
    return (Math.atan2(dx, dy) / RAD + 360) % 360
}

/** Seconds since the start at every sample, without breaks. */
export function rideTimes(
    profile: Profile,
    rider: Rider,
    effort: number,
    crr: number,
    wind?: WindConditions,
    walking: Walk[] = [],
): number[] {
    const { step, elevation: e, position } = profile
    const times = [0]
    let first = 0
    for (let i = 1; i < e.length; i++) {
        const grade = step > 0 ? (e[i] - e[i - 1]) / step : 0
        // riders push uphill, cruise on the flat and coast downhill
        const share = grade > 0.015 ? effort : grade > -0.01 ? effort * 0.9 : effort * 0.4
        let headwindMs = 0
        if (wind && wind.speedMs > 0) {
            const bearing = segmentBearingDeg(position[i - 1], position[i])
            // wind.fromDeg == bearing means pure headwind (+speedMs)
            headwindMs = wind.speedMs * Math.cos((wind.fromDeg - bearing) * RAD)
        }
        // A short dismount may occupy only a fraction of a chart sample.
        const end = i * step
        const start = end - step
        while (first < walking.length && walking[first].to <= start) first++
        let pushed = 0
        for (let j = first; j < walking.length && walking[j].from < end; j++)
            pushed += Math.min(end, walking[j].to) - Math.max(start, walking[j].from)
        const speed = speedAt(rider.ftp * share, grade, rider.weight + BIKE_KG, crr, headwindMs, wind?.tempC)
        times.push(times[i - 1] + (step - pushed) / speed + pushed / (4 / 3.6))
    }
    return times
}
