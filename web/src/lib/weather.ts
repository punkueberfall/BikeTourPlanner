import type { WindConditions } from './profile'
import type { Point2 } from './routing'

export interface LiveWeather extends WindConditions {
    /** km/h for display */
    speedKmh: number
    tempC: number
}

const COMPASS_SHORT = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW']
export const windCompass = (fromDeg: number) => COMPASS_SHORT[Math.round(((fromDeg % 360) + 360) % 360 / 45) % 8]

/** Keyless Open-Meteo current wind & temperature at the given coordinate. */
export async function fetchWind(point: Point2, signal?: AbortSignal): Promise<LiveWeather> {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${point[1].toFixed(4)}&longitude=${point[0].toFixed(4)}&current=temperature_2m,wind_speed_10m,wind_direction_10m&wind_speed_unit=kmh`
    const res = await fetch(url, { signal: signal ?? AbortSignal.timeout(6000) })
    if (!res.ok) throw new Error('Wetterdaten sind gerade nicht erreichbar.')
    const json = (await res.json()) as {
        current?: { temperature_2m?: number; wind_speed_10m?: number; wind_direction_10m?: number }
    }
    const c = json.current
    if (
        !c ||
        typeof c.wind_speed_10m !== 'number' ||
        typeof c.wind_direction_10m !== 'number' ||
        typeof c.temperature_2m !== 'number'
    )
        throw new Error('Ungültige Wetterdaten.')
    return {
        speedKmh: c.wind_speed_10m,
        speedMs: c.wind_speed_10m / 3.6,
        fromDeg: c.wind_direction_10m,
        tempC: c.temperature_2m,
    }
}
