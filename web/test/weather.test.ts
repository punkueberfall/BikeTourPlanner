import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWind, windCompass } from '../src/lib/weather'

afterEach(() => vi.unstubAllGlobals())

describe('weather', () => {
    it('formats meteorological wind directions cleanly', () => {
        expect(windCompass(0)).toBe('N')
        expect(windCompass(90)).toBe('O')
        expect(windCompass(225)).toBe('SW')
        expect(windCompass(350)).toBe('N')
    })

    it('fetches current wind & temperature from Open-Meteo', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue({
                ok: true,
                json: async () => ({ current: { temperature_2m: 14.5, wind_speed_10m: 18, wind_direction_10m: 270 } }),
            }),
        )
        const w = await fetchWind([15.44, 47.07])
        expect(w.speedKmh).toBe(18)
        expect(w.speedMs).toBeCloseTo(5, 5)
        expect(w.fromDeg).toBe(270)
        expect(w.tempC).toBe(14.5)
    })
})
