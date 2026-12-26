import type { Profile, WindConditions } from './profile'
import type { Point2 } from './routing'

export interface LiveWeather extends WindConditions {
    /** km/h for display */
    speedKmh: number
    /** wind gusts in km/h */
    gustsKmh: number
    tempC: number
    /** mm/h */
    precipitationMm: number
    /** WMO weather interpretation code */
    weatherCode: number
    /** short German weather label */
    condition: string
}

export interface WindAnalysis {
    /** average headwind (+m/s) or tailwind (-m/s) on first half of the route */
    firstHalfHeadwindMs: number
    /** average headwind (+m/s) or tailwind (-m/s) on second half of the route */
    secondHalfHeadwindMs: number
    /** share of route distance with headwind > 1 m/s (0..1) */
    headwindShare: number
    /** share of route distance with tailwind > 1 m/s (0..1) */
    tailwindShare: number
    /** true when reversing the route yields meaningfully better "headwind out, tailwind home" */
    preferReverse: boolean
}

const COMPASS_SHORT = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW']
export const windCompass = (fromDeg: number) => COMPASS_SHORT[Math.round((((fromDeg % 360) + 360) % 360) / 45) % 8]

export function weatherLabel(code: number): string {
    if (code === 0) return 'Klar'
    if (code <= 2) return 'Leicht bewölkt'
    if (code === 3) return 'Bewölkt'
    if (code === 45 || code === 48) return 'Nebel'
    if (code >= 51 && code <= 57) return 'Nieselregen'
    if (code >= 61 && code <= 67) return 'Regen'
    if (code >= 71 && code <= 77) return 'Schnee'
    if (code >= 80 && code <= 82) return 'Regenschauer'
    if (code >= 85 && code <= 86) return 'Schneeschauer'
    if (code >= 95) return 'Gewitter'
    return 'Wechselhaft'
}

const RAD = Math.PI / 180

function segmentBearingDeg(a: [number, number], b: [number, number]): number {
    const dx = (b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * RAD)
    const dy = b[1] - a[1]
    return (Math.atan2(dx, dy) / RAD + 360) % 360
}

/**
 * Computes headwind/tailwind balance across the first and second halves of a route.
 * Positive values mean headwind, negative values mean tailwind.
 * Golden cycling rule: prefer headwind first, tailwind on the way home.
 */
export function analyzeWind(profile: Pick<Profile, 'position'>, wind: WindConditions): WindAnalysis {
    const pts = profile.position
    const segs = pts.length - 1
    if (segs <= 0 || wind.speedMs <= 0) {
        return {
            firstHalfHeadwindMs: 0,
            secondHalfHeadwindMs: 0,
            headwindShare: 0,
            tailwindShare: 0,
            preferReverse: false,
        }
    }
    const mid = Math.floor(segs / 2)
    let firstSum = 0
    let firstCount = 0
    let secondSum = 0
    let secondCount = 0
    let headCount = 0
    let tailCount = 0
    for (let i = 0; i < segs; i++) {
        const bearing = segmentBearingDeg(pts[i], pts[i + 1])
        const hw = wind.speedMs * Math.cos((wind.fromDeg - bearing) * RAD)
        if (i < mid) {
            firstSum += hw
            firstCount++
        } else {
            secondSum += hw
            secondCount++
        }
        if (hw > 1) headCount++
        else if (hw < -1) tailCount++
    }
    const firstHalfHeadwindMs = firstCount ? firstSum / firstCount : 0
    const secondHalfHeadwindMs = secondCount ? secondSum / secondCount : 0
    // Reversing swaps first/second half AND negates headwind->tailwind on every segment!
    // Wait: reversing a segment turns headwind (+h) into tailwind (-h):
    // Forward second-half headwind = secondHalfHeadwindMs.
    // Reversed second-half headwind = -firstHalfHeadwindMs (you ride the first half backwards on the way home!).
    // So forward "headwind out, tailwind home" score = firstHalfHeadwindMs - secondHalfHeadwindMs.
    // Reversed "headwind out, tailwind home" score = (-secondHalfHeadwindMs) - (-firstHalfHeadwindMs) = firstHalfHeadwindMs - secondHalfHeadwindMs?
    // Check carefully! For an out-and-back / loop:
    // Forward: out = first half (hw1), home = second half (hw2). Ideal: hw1 > 0, hw2 < 0 -> (hw1 - hw2) is large positive.
    // Reversed: out = second half backwards (-hw2), home = first half backwards (-hw1).
    // Ideal for reversed: -hw2 > 0 (i.e. hw2 < 0) and -hw1 < 0 (i.e. hw1 > 0)? No!
    // Look at a loop:
    //   Suppose wind blows from North (0°).
    //   Loop goes East first (90°, crosswind 0), then North (0°, headwind +v), then West (270°, crosswind 0), then South (180°, tailwind -v).
    //   First half: East -> North (avg hw1 = +0.5v). Second half: West -> South (avg hw2 = -0.5v).
    //   If you reverse it: First half is South backwards (= North, +0.5v) -> West backwards (= East, 0)... wait:
    //   On a symmetric loop: North then South vs South then North:
    //   Case 1 (South -> West -> North -> East): first half goes South (tailwind -v) -> West (0), hw1 = -0.5v; second half goes North (headwind +v) -> East (0), hw2 = +0.5v!
    //   Reverse Case 1: first half goes East backwards (= West, 0) -> North backwards (= South, tailwind -v) -> still hw1' = -0.5v!
    //   AHA! On a closed loop, reversing swaps CW <-> CCW (which flips North-first vs South-first when the loop is asymmetric, e.g. valley out + ridge back, OR flips the 2nd half from +hw2 to -hw1!).
    //   Specifically:
    //     Forward home-leg headwind = secondHalfHeadwindMs.
    //     Reversed home-leg headwind = -firstHalfHeadwindMs.
    //     Reversing gives a BETTER tailwind home whenever (-firstHalfHeadwindMs) < secondHalfHeadwindMs - 0.6
    //     i.e., firstHalfHeadwindMs + secondHalfHeadwindMs > 0.6 (net headwind overall, or asymmetric loop where home leg improves!)
    //     WAIT: on a closed loop, sum of vector displacements = 0, so average(hw) over equal-length segments ≈ 0 => hw1 ≈ -hw2!
    //     Wait: if hw1 = -hw2, then -hw1 = hw2! Let's check!
    //     Think of a square loop starting at Bottom-Left (0,0), wind from North (0°):
    //     CW:  North (+v) -> East (0) -> South (-v) -> West (0).
    //          1st half: North (+v) + East (0) => hw1 = +0.5v (HEADWIND FIRST!)
    //          2nd half: South (-v) + West (0) => hw2 = -0.5v (TAILWIND HOME!)
    //     CCW (reversed!): West backwards (= East, 0) -> South backwards (= North, +v) -> East backwards (= West, 0) -> North backwards (= South, -v)!
    //          1st half: East (0) + North (+v) => hw1' = +0.5v!
    //          2nd half: West (0) + South (-v) => hw2' = -0.5v!
    //     WHAT ABOUT starting at Middle-Left, going South first?
    //     Loop going South (-v) -> East (0) -> North (+v) -> West (0):
    //       1st half: South (-v) + East (0) => hw1 = -0.5v (TAILWIND FIRST, bad!)
    //       2nd half: North (+v) + West (0) => hw2 = +0.5v (HEADWIND HOME, bad!)
    //     Now REVERSE that loop: West backwards (= East, 0) -> North backwards (= South, -v) -> East backwards (= West, 0) -> South backwards (= North, +v)!
    //       1st half: East (0) + South (-v) => hw1' = -0.5v! STILL tailwind first, headwind home!!
    //     BECAUSE a closed loop pointing South from Start ALWAYS goes South first and North back, regardless of CW or CCW!!
    //     To get HEADWIND FIRST and TAILWIND HOME on a loop from Start:
    //       - For a **loop**, you MUST pick a compass heading **INTO THE WIND** (North when wind is from North)! Then the outbound leg goes North (headwind) and the return leg goes South (tailwind)!
    //       - For a **point-to-point (one-way)** route, reversing turns net headwind into net tailwind (`avgHeadwindMs > 0.8`)!
    //       - For a **loop where the first/second half aren't symmetric in length** (e.g. direct flat valley out, twisty longer climb back), reversing shifts the wind balance between halves: `reversedHome = -firstHalfHeadwindMs` vs `forwardHome = secondHalfHeadwindMs`!
    const reversedHomeHeadwindMs = -firstHalfHeadwindMs
    const preferReverse =
        wind.speedMs >= 2.2 && secondHalfHeadwindMs > 0.6 && reversedHomeHeadwindMs < secondHalfHeadwindMs - 0.8
    return {
        firstHalfHeadwindMs,
        secondHalfHeadwindMs,
        headwindShare: headCount / segs,
        tailwindShare: tailCount / segs,
        preferReverse,
    }
}

/** Formats signed headwind (+m/s) / tailwind (-m/s) in concise German km/h. */
export function formatHalfWind(headwindMs: number): string {
    const kmh = Math.round(Math.abs(headwindMs) * 3.6)
    if (kmh < 3) return 'Seitenwind'
    return headwindMs > 0 ? `${kmh} km/h Gegenwind` : `${kmh} km/h Rückenwind`
}

/** Keyless Open-Meteo current wind, gusts, precipitation, weather code & temperature. */
export async function fetchWind(point: Point2, signal?: AbortSignal): Promise<LiveWeather> {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${point[1].toFixed(4)}&longitude=${point[0].toFixed(4)}&current=temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,weather_code&wind_speed_unit=kmh`
    const res = await fetch(url, { signal: signal ?? AbortSignal.timeout(6000) })
    if (!res.ok) throw new Error('Wetterdaten sind gerade nicht erreichbar.')
    const json = (await res.json()) as {
        current?: {
            temperature_2m?: number
            wind_speed_10m?: number
            wind_direction_10m?: number
            wind_gusts_10m?: number
            precipitation?: number
            weather_code?: number
        }
    }
    const c = json.current
    if (
        !c ||
        typeof c.wind_speed_10m !== 'number' ||
        typeof c.wind_direction_10m !== 'number' ||
        typeof c.temperature_2m !== 'number'
    )
        throw new Error('Ungültige Wetterdaten.')
    const code = typeof c.weather_code === 'number' ? c.weather_code : 0
    return {
        speedKmh: c.wind_speed_10m,
        speedMs: c.wind_speed_10m / 3.6,
        gustsKmh: typeof c.wind_gusts_10m === 'number' ? c.wind_gusts_10m : c.wind_speed_10m,
        fromDeg: c.wind_direction_10m,
        tempC: c.temperature_2m,
        precipitationMm: typeof c.precipitation === 'number' ? c.precipitation : 0,
        weatherCode: code,
        condition: weatherLabel(code),
    }
}
