import { describe, expect, it } from 'vitest'
import { deduplicateApproaches, type ClimbApproach } from '../src/lib/approaches'
import { isPassFeature } from '../src/lib/places'

describe('climb approaches & pass detection', () => {
    it('detects passes, saddles, peaks and pass-like names', () => {
        expect(isPassFeature({ osm_key: 'mountain_pass', osm_value: 'yes' }, 'Rechberg')).toBe(true)
        expect(isPassFeature({ osm_key: 'natural', osm_value: 'saddle' }, 'Gollersattel')).toBe(true)
        expect(isPassFeature({ osm_key: 'place', osm_value: 'locality' }, 'Gollersattel')).toBe(true)
        expect(isPassFeature({ osm_key: 'place', osm_value: 'city' }, 'Graz')).toBe(false)
    })

    it('deduplicates overlapping approaches and keeps distinct pass sides', () => {
        const summit: [number, number] = [15.52, 47.24]
        const northFull: ClimbApproach = {
            fromHeading: 0,
            start: [15.52, 47.28],
            summit,
            coords: [[15.52, 47.28], [15.52, 47.26], [15.52, 47.25], summit],
            length: 4400,
            gain: 310,
            grade: 7.0,
        }
        const northPartial: ClimbApproach = {
            fromHeading: 10,
            start: [15.521, 47.265],
            summit,
            coords: [[15.521, 47.265], [15.52, 47.258], [15.5205, 47.25], summit],
            length: 2500,
            gain: 180,
            grade: 7.2,
        }
        const southSide: ClimbApproach = {
            fromHeading: 180,
            start: [15.52, 47.20],
            summit,
            coords: [[15.52, 47.20], [15.52, 47.215], [15.52, 47.228], summit],
            length: 4100,
            gain: 260,
            grade: 6.3,
        }
        const kept = deduplicateApproaches([northPartial, southSide, northFull])
        expect(kept.map(a => a.gain)).toEqual([310, 260])
    })
})
