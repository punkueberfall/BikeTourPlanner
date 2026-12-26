import { afterEach, describe, expect, it, vi } from 'vitest'
import { analyzeWind, fetchWind, formatHalfWind, weatherLabel, windCompass } from '../src/lib/weather'

afterEach(() => vi.unstubAllGlobals())

describe('weather', () => {
    it('formats meteorological wind directions and WMO conditions cleanly', () => {
        expect(windCompass(0)).toBe('N')
        expect(windCompass(90)).toBe('O')
        expect(windCompass(225)).toBe('SW')
        expect(windCompass(350)).toBe('N')
        expect(weatherLabel(0)).toBe('Klar')
        expect(weatherLabel(63)).toBe('Regen')
        expect(weatherLabel(95)).toBe('Gewitter')
        expect(formatHalfWind(4)).toBe('14 km/h Gegenwind')
        expect(formatHalfWind(-4)).toBe('14 km/h Rückenwind')
        expect(formatHalfWind(0.2)).toBe('Seitenwind')
    })

    it('analyzes headwind vs tailwind across route halves and recommends reversing headwind-heavy routes', () => {
        // Going due North (0°) then returning South (180°) with wind FROM North (0°): headwind out, tailwind home
        const idealLoop: [number, number][] = [
            [15.4, 47.0],
            [15.4, 47.1],
            [15.4, 47.2],
            [15.4, 47.1],
            [15.4, 47.0],
        ]
        const ideal = analyzeWind({ position: idealLoop }, { speedMs: 6, fromDeg: 0 })
        expect(ideal.firstHalfHeadwindMs).toBeGreaterThan(5)
        expect(ideal.secondHalfHeadwindMs).toBeLessThan(-5)
        expect(ideal.preferReverse).toBe(false)

        // One-way pure headwind into North wind -> recommends reversing
        const oneWayHead: [number, number][] = [
            [15.4, 47.0],
            [15.4, 47.1],
            [15.4, 47.2],
        ]
        const bad = analyzeWind({ position: oneWayHead }, { speedMs: 6, fromDeg: 0 })
        expect(bad.preferReverse).toBe(true)
    })

    it('fetches current wind, gusts, precipitation & temperature from Open-Meteo', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue({
                ok: true,
                json: async () => ({
                    current: {
                        temperature_2m: 14.5,
                        wind_speed_10m: 18,
                        wind_direction_10m: 270,
                        wind_gusts_10m: 31,
                        precipitation: 0.4,
                        weather_code: 61,
                    },
                }),
            }),
        )
        const w = await fetchWind([15.44, 47.07])
        expect(w.speedKmh).toBe(18)
        expect(w.gustsKmh).toBe(31)
        expect(w.precipitationMm).toBe(0.4)
        expect(w.condition).toBe('Regen')
        expect(w.speedMs).toBeCloseTo(5, 5)
        expect(w.fromDeg).toBe(270)
        expect(w.tempC).toBe(14.5)
    })
})
