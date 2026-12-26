import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    clearPlaceCache,
    featureRank,
    pickPlaceName,
    placeKey,
    resolveRoutePlaces,
    reversePlace,
    searchPlaces,
} from '../src/lib/places'
import { buildProfile, findClimbs } from '../src/lib/profile'
import { line } from './helpers'

afterEach(() => {
    vi.unstubAllGlobals()
    clearPlaceCache()
})

describe('places', () => {
    it('prioritizes passes and peaks over villages and streets', () => {
        const picked = pickPlaceName([
            { properties: { osm_key: 'highway', osm_value: 'secondary', name: 'Gaberlstraße' } },
            { properties: { osm_key: 'place', osm_value: 'village', name: 'Salla' } },
            { properties: { osm_key: 'mountain_pass', osm_value: 'yes', name: 'Gaberl' } },
        ])
        expect(picked).toBe('Gaberl')
        expect(featureRank({ osm_key: 'natural', osm_value: 'peak', name: 'Schöckl' })).toBeGreaterThan(
            featureRank({ osm_key: 'place', osm_value: 'village', name: 'St. Radegund' }),
        )
    })

    it('caches reverse geocoding results and survives network failure', async () => {
        const f = vi.fn().mockResolvedValueOnce({
            ok: true,
            json: async () => ({
                features: [{ properties: { osm_key: 'natural', osm_value: 'peak', name: 'Schöckl' } }],
            }),
        })
        vi.stubGlobal('fetch', f)
        expect(await reversePlace([15.466, 47.198])).toBe('Schöckl')
        expect(await reversePlace([15.466, 47.198])).toBe('Schöckl')
        expect(f).toHaveBeenCalledTimes(1)

        f.mockRejectedValueOnce(new TypeError('offline'))
        expect(await reversePlace([15.0, 47.0])).toBe('')
    })

    it('resolves destination and climb tops and reuses existing names', async () => {
        const ramp = Array.from({ length: 60 }, (_, i) => 400 + i * 5)
        const profile = buildProfile(line(ramp))
        const climbs = findClimbs(profile)
        expect(climbs.length).toBeGreaterThan(0)
        const endKey = placeKey(profile.position.at(-1)!)
        const f = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                features: [{ properties: { osm_key: 'natural', osm_value: 'saddle', name: 'Rechberg' } }],
            }),
        })
        vi.stubGlobal('fetch', f)
        const names = await resolveRoutePlaces(profile, climbs, { [endKey]: 'Semriach' })
        expect(names[endKey]).toBe('Semriach')
        expect(Object.values(names).some(v => v === 'Rechberg' || v === 'Semriach')).toBe(true)
    })

    it('parses forward place search results', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue({
                ok: true,
                json: async () => ({
                    features: [
                        {
                            geometry: { coordinates: [15.4395, 47.0707] },
                            properties: { name: 'Graz', state: 'Steiermark', country: 'Österreich' },
                        },
                    ],
                }),
            }),
        )
        const results = await searchPlaces('Graz', [15.4, 47.0])
        expect(results).toEqual([
            { name: 'Graz', detail: 'Steiermark, Österreich', point: [15.4395, 47.0707], isPass: false },
        ])
        expect(await searchPlaces('a')).toEqual([])
    })
})
