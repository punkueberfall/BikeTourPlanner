import { afterEach, expect, it, vi } from 'vitest'
import { fetchRoute } from '../src/lib/routing'
import { parseSyncPayload } from '../src/lib/sync'
import { parseBackup, toBackup } from '../src/lib/store'
import { textures } from '../src/ui/map/textures'
import type { Section } from '../src/lib/sections'
// @ts-expect-error plain ESM server module in nas/
import { validatePayload } from '../../nas/sync.mjs'
import { line, route, tour } from './helpers'

afterEach(() => vi.unstubAllGlobals())

it('keeps ground and road separate, merges identical neighbours and leaves missing tags unknown', async () => {
    const coords = line([0, 0, 0])
    vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
            status: 200,
            text: async () =>
                JSON.stringify({
                    features: [
                        {
                            geometry: { coordinates: coords },
                            properties: {
                                'track-length': '210',
                                'filtered ascend': '0',
                                messages: [
                                    ['Distance', 'WayTags'],
                                    ['40', 'highway=primary_link surface=asphalt'],
                                    ['10', 'highway=primary surface=concrete'],
                                    ['0', 'highway=secondary'],
                                    ['50', 'highway=cycleway surface=fine_gravel'],
                                    ['50', 'highway=path'],
                                    ['25', 'highway=track surface=dirt'],
                                    ['25', 'highway=secondary surface=sett'],
                                ],
                            },
                        },
                    ],
                }),
        }),
    )
    const r = await fetchRoute({
        points: [
            [15, 47],
            [15.01, 47],
        ],
        typeId: 'tour',
        flexible: true,
    })
    expect(r.sections).toEqual([
        [0.25, 'paved', 'main'],
        [0.5, 'gravel', 'cycle'],
        [0.75, 'unknown', 'path'],
        [0.875, 'natural', 'track'],
        [1, 'blocks', 'regional'],
    ])
})
const sections: Section[] = [
    [0.25, 'gravel', 'main'],
    [0.75, 'gravel', 'local'],
    [1, 'unknown', 'path'],
]
it('interpolates within edges and joins like surfaces despite a road class change', () => {
    const coords = line([0, 0, 0])
    const { features, legend } = textures(coords, sections, 'ground')
    expect(legend.map(l => l.share)).toEqual([0.75, 0.25])
    const lines = features.map(f => f.geometry.coordinates)
    expect(lines[0]).toHaveLength(3)
    expect(lines[0].at(-1)).toEqual(lines[1][0])
    expect(lines[1][0][0]).toBeCloseTo((coords[1][0] + coords[2][0]) / 2, 9)
    expect(textures(coords, sections, 'road').legend.map(l => l.share)).toEqual([0.5, 0.25, 0.25])
})
it('can cross multiple boundaries in one edge, including repeated coordinates', () => {
    const coords = line([0, 0])
    const result = textures(
        [coords[0], ...coords],
        [
            [0.1, 'gravel', 'path'],
            [0.4, 'blocks', 'local'],
            [1, 'unknown', 'main'],
        ],
        'ground',
    )
    expect(result.features).toHaveLength(3)
    expect(result.features[1].geometry.coordinates[0][0]).toBeCloseTo(
        coords[0][0] + 0.1 * (coords[1][0] - coords[0][0]),
        9,
    )
    expect(textures([coords[0], coords[0]], sections, 'road').features).toEqual([])
})
it('round trips through backup and sync, while rejecting invalid section data on both peers', () => {
    const t = tour({ route: route({ sections }) })
    const data = { version: 1, tours: [t], deleted: {} }
    expect(parseBackup(toBackup([t]))[0].route.sections).toEqual(sections)
    expect(parseSyncPayload(data)?.tours[0].route.sections).toEqual(sections)
    expect(validatePayload(data)?.tours[0].route.sections).toEqual(sections)
    for (const bad of [
        [],
        [[1, 'mud', 'bad']],
        [[0.9, 'gravel', 'track']],
        [
            [0.6, 'unknown', 'local'],
            [0.5, 'unknown', 'path'],
            [1, 'unknown', 'main'],
        ],
    ]) {
        const invalid = { ...data, tours: [{ ...t, route: { ...t.route, sections: bad } }] }
        expect(parseSyncPayload(invalid)).toBeNull()
        expect(validatePayload(invalid)).toBeNull()
    }
})

it('keeps separated stretches of the same kind selectable, including undashed sections', () => {
    const result = textures(
        line([0, 0, 0, 0]),
        [
            [0.3, 'paved', 'local'],
            [0.7, 'gravel', 'track'],
            [1, 'paved', 'local'],
        ],
        'ground',
    )
    expect(result.features.map(f => f.properties?.pattern)).toEqual([0, 2, 0])
    expect(result.legend.map(l => l.pattern)).toEqual([0, 2])
})
