import { buildProfile, rideTimes, type Rider } from './profile'
import { rideType } from './rideTypes'
import type { Tour } from './store'

export interface Ride {
    tour: Tour
    date: string
    distance: number
    ascend: number
    seconds: number
}

export const tourSeconds = (tour: Tour, rider: Rider): number => {
    const type = rideType(tour.typeId)
    const times = rideTimes(
        buildProfile(tour.route.coords, tour.route.distance),
        rider,
        type.effort,
        type.crr,
        undefined,
        tour.route.walking,
    )
    return times[times.length - 1]
}

/** One entry per date a tour was ridden, oldest first. */
export function ridesOf(tours: Tour[], rider: Rider): Ride[] {
    return tours
        .filter(t => t.rides.length)
        .flatMap(tour => {
            const seconds = tourSeconds(tour, rider)
            return tour.rides.map(date => ({
                tour,
                date,
                distance: tour.route.distance,
                ascend: tour.route.ascend,
                seconds,
            }))
        })
        .sort((a, b) => a.date.localeCompare(b.date))
}

export const yearsOf = (rides: Ride[]): number[] =>
    [...new Set(rides.map(r => Number(r.date.slice(0, 4))))].sort((a, b) => b - a)

export interface Totals {
    rides: number
    distance: number
    ascend: number
    seconds: number
}

export const totals = (rides: Ride[]): Totals =>
    rides.reduce(
        (t, r) => ({
            rides: t.rides + 1,
            distance: t.distance + r.distance,
            ascend: t.ascend + r.ascend,
            seconds: t.seconds + r.seconds,
        }),
        { rides: 0, distance: 0, ascend: 0, seconds: 0 },
    )

/** Twelve entries, January to December. */
export const byMonth = (rides: Ride[]): Totals[] =>
    Array.from({ length: 12 }, (_, m) => totals(rides.filter(r => Number(r.date.slice(5, 7)) === m + 1)))

export function byType(rides: Ride[]): { typeId: string; totals: Totals }[] {
    const ids = [...new Set(rides.map(r => rideType(r.tour.typeId).id))]
    return ids
        .map(typeId => ({ typeId, totals: totals(rides.filter(r => rideType(r.tour.typeId).id === typeId)) }))
        .sort((a, b) => b.totals.distance - a.totals.distance)
}

/** Metres per surface; imported tracks carry no surface and count as unknown. */
export function surfaceMix(rides: Ride[]): { paved: number; unpaved: number; unknown: number } {
    const mix = { paved: 0, unpaved: 0, unknown: 0 }
    for (const r of rides) {
        const { paved = 0, unpaved = 0 } = r.tour.route.surface
        mix.paved += paved
        mix.unpaved += unpaved
        mix.unknown += Math.max(0, r.distance - paved - unpaved)
    }
    return mix
}

export type Metric = 'distance' | 'ascend'

const dayOfYear = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number)
    return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86_400_000)
}

/** Running total for every day of the year, up to `until` (YYYY-MM-DD) when that lies in the year. */
export function runningTotal(rides: Ride[], year: number, metric: Metric, until: string): number[] {
    const days = until.startsWith(`${year}-`) ? dayOfYear(until) + 1 : dayOfYear(`${year}-12-31`) + 1
    const daily = Array<number>(days).fill(0)
    for (const r of rides) if (r.date.startsWith(`${year}-`)) daily[Math.min(dayOfYear(r.date), days - 1)] += r[metric]
    let sum = 0
    return daily.map(v => (sum += v))
}
