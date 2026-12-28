// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rideType, WAYS, waysDeviation, waysOf } from '../src/lib/rideTypes'
import { fetchRoute, type Point3 } from '../src/lib/routing'
import type { Suggestion } from '../src/lib/suggest'
import { WaysNote } from '../src/ui/planner/Controls'
import { FindPanel } from '../src/ui/planner/FindPanel'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const A: Point3 = [15.0, 47.0, 0]
const B: Point3 = [15.01, 47.0, 0]
const C: Point3 = [15.02, 47.0, 0]

const header = ['Longitude', 'Latitude', 'Elevation', 'Distance', 'WayTags']
const brouterReply = (distance: number, ...rows: [metres: number, tags: string][]) => ({
    status: 200,
    text: async () =>
        JSON.stringify({
            features: [
                {
                    properties: {
                        'track-length': String(distance),
                        'filtered ascend': '10',
                        messages: [header, ...rows.map(([m, tags]) => ['0', '0', '0', String(m), tags])],
                    },
                    geometry: { coordinates: [A, B, C] },
                },
            ],
        }),
})

let host: HTMLDivElement
let root: Root

beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
})

afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
})

describe('way preferences vs strict constraints', () => {
    it('marks every way option as a soft preference and avoids misleading "Nur" labels', () => {
        for (const w of WAYS) {
            expect(w.strict).toBe(false)
            expect(w.name).not.toMatch(/^Nur\s/i)
        }
        expect(waysOf('side').name).toBe('Nebenstraßen bevorzugt')
        expect(waysOf('side').hint).toContain('Präferenz')
        expect(waysOf('bikeonly').name).toBe('Möglichst nur Radweg')
        expect(waysOf('bikeonly').hint).toContain('Präferenz')
    })

    it('reports no deviation when the route stays within the preference or for neutral modes', () => {
        const clean = { paved: 1, unpaved: 0, network: 0, busy: 0, main: 0, cycleway: 1, climbPerKm: 5, turnsPerKm: 1 }
        expect(waysDeviation('any', clean)).toBeNull()
        expect(waysDeviation('quiet', { ...clean, busy: 0.4, main: 0.4 })).toBeNull()
        expect(waysDeviation('bike', { ...clean, cycleway: 0.2 })).toBeNull()
        expect(waysDeviation('bikeonly', clean)).toBeNull()
        expect(waysDeviation('side', clean)).toBeNull()
        expect(waysDeviation('side', null)).toBeNull()
    })

    it('surfaces fallback segments for a disconnected cycle network before adoption', async () => {
        // 700 m cycleway split around a 300 m residential connector because the cycle network is disconnected
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValue(
                    brouterReply(
                        1000,
                        [400, 'highway=cycleway surface=asphalt'],
                        [300, 'highway=residential surface=asphalt'],
                        [300, 'highway=cycleway surface=asphalt'],
                    ),
                ),
        )
        const route = await fetchRoute({
            points: [
                [15.0, 47.0],
                [15.02, 47.0],
            ],
            typeId: 'tour',
            flexible: false,
            extraCosts: [waysOf('bikeonly').costs],
        })
        expect(route.facts?.cycleway).toBeCloseTo(0.7, 5)
        const deviation = waysDeviation('bikeonly', route.facts)
        expect(deviation).not.toBeNull()
        expect(deviation!.kind).toBe('cycleway')
        expect(deviation!.share).toBeCloseTo(0.3, 5)
        expect(deviation!.message).toContain('Präferenz, keine harte Sperre')

        act(() => {
            root.render(<WaysNote facts={route.facts!} ways="bikeonly" />)
        })
        expect(host.querySelector('.ways-deviation')?.textContent).toContain('30 % über andere Wege')

        const suggestion: Suggestion = { route, points: [], heading: 90 }
        act(() => {
            root.render(
                <FindPanel
                    type={rideType('tour')}
                    ways="bikeonly"
                    start={[15.0, 47.0]}
                    shape="loop"
                    length={[10, 20]}
                    ascend={[0, Infinity]}
                    windOpt={false}
                    searchWind={null}
                    searching={false}
                    progress={null}
                    searchError=""
                    suggestions={[suggestion]}
                    missed={false}
                    selected={null}
                    suggestionMeta={[{ seconds: 1800, windNote: '' }]}
                    onLocate={vi.fn()}
                    onShape={vi.fn()}
                    onLength={vi.fn()}
                    onAscend={vi.fn()}
                    onToggleWind={vi.fn()}
                    onFind={vi.fn()}
                    onCancel={vi.fn()}
                    onChoose={vi.fn()}
                />,
            )
        })
        expect(host.querySelector('.found .ways-deviation')?.textContent).toContain('30 % nicht Radweg')
    })

    it('surfaces main-road fallback when a destination is only accessible by a main road', async () => {
        // 850 m quiet residential street followed by 150 m mandatory primary road to reach the destination
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValue(
                    brouterReply(
                        1000,
                        [850, 'highway=residential surface=asphalt'],
                        [150, 'highway=primary surface=asphalt'],
                    ),
                ),
        )
        const route = await fetchRoute({
            points: [
                [15.0, 47.0],
                [15.02, 47.0],
            ],
            typeId: 'tour',
            flexible: false,
            extraCosts: [waysOf('side').costs],
        })
        expect(route.facts?.main).toBeCloseTo(0.15, 5)
        const deviation = waysDeviation('side', route.facts)
        expect(deviation).not.toBeNull()
        expect(deviation!.kind).toBe('main')
        expect(deviation!.share).toBeCloseTo(0.15, 5)
        expect(deviation!.message).toContain('Präferenz, keine harte Sperre')

        act(() => {
            root.render(<WaysNote facts={route.facts!} ways="side" />)
        })
        expect(host.querySelector('.ways-deviation')?.textContent).toContain('15 % größere Straßen')

        const suggestion: Suggestion = { route, points: [], heading: 180 }
        act(() => {
            root.render(
                <FindPanel
                    type={rideType('tour')}
                    ways="side"
                    start={[15.0, 47.0]}
                    shape="oneway"
                    length={[1, 5]}
                    ascend={[0, Infinity]}
                    windOpt={false}
                    searchWind={null}
                    searching={false}
                    progress={null}
                    searchError=""
                    suggestions={[suggestion]}
                    missed={false}
                    selected={null}
                    suggestionMeta={[{ seconds: 300, windNote: '' }]}
                    onLocate={vi.fn()}
                    onShape={vi.fn()}
                    onLength={vi.fn()}
                    onAscend={vi.fn()}
                    onToggleWind={vi.fn()}
                    onFind={vi.fn()}
                    onCancel={vi.fn()}
                    onChoose={vi.fn()}
                />,
            )
        })
        expect(host.querySelector('.found .ways-deviation')?.textContent).toContain('15 % größere Straße')
    })

    it.each([
        {
            ways: 'bikeonly' as const,
            label: '0.4 %',
            facts: {
                paved: 1,
                unpaved: 0,
                network: 0,
                busy: 0,
                main: 0,
                cycleway: 0.996,
                climbPerKm: 5,
                turnsPerKm: 1,
            },
            expectedShare: 0.004,
            expectedMessage: 'Diese Route führt zu < 1 % über andere Wege (Präferenz, keine harte Sperre).',
            expectedPanel: '< 1 % nicht Radweg',
            forbidden: 'gibt es hier nicht',
        },
        {
            ways: 'bikeonly' as const,
            label: '0.5 %',
            facts: {
                paved: 1,
                unpaved: 0,
                network: 0,
                busy: 0,
                main: 0,
                cycleway: 0.995,
                climbPerKm: 5,
                turnsPerKm: 1,
            },
            expectedShare: 0.005,
            expectedMessage: 'Diese Route führt zu 1 % über andere Wege (Präferenz, keine harte Sperre).',
            expectedPanel: '1 % nicht Radweg',
            forbidden: 'gibt es hier nicht',
        },
        {
            ways: 'side' as const,
            label: '0.4 %',
            facts: {
                paved: 1,
                unpaved: 0,
                network: 0,
                busy: 0,
                main: 0.004,
                cycleway: 1,
                climbPerKm: 5,
                turnsPerKm: 1,
            },
            expectedShare: 0.004,
            expectedMessage: 'Diese Route enthält < 1 % größere Straßen (Präferenz, keine harte Sperre).',
            expectedPanel: '< 1 % größere Straße',
            forbidden: 'geht es hier nicht',
        },
        {
            ways: 'side' as const,
            label: '0.5 %',
            facts: {
                paved: 1,
                unpaved: 0,
                network: 0,
                busy: 0,
                main: 0.005,
                cycleway: 1,
                climbPerKm: 5,
                turnsPerKm: 1,
            },
            expectedShare: 0.005,
            expectedMessage: 'Diese Route enthält 1 % größere Straßen (Präferenz, keine harte Sperre).',
            expectedPanel: '1 % größere Straße',
            forbidden: 'geht es hier nicht',
        },
    ])(
        'reports $label deviation factually for $ways in WaysNote and FindPanel',
        ({ ways, facts, expectedShare, expectedMessage, expectedPanel, forbidden }) => {
            const deviation = waysDeviation(ways, facts)
            expect(deviation).not.toBeNull()
            expect(deviation!.share).toBeCloseTo(expectedShare, 5)
            expect(deviation!.message).toBe(expectedMessage)
            expect(deviation!.message).not.toContain(forbidden)

            act(() => {
                root.render(<WaysNote facts={facts} ways={ways} />)
            })
            expect(host.querySelector('.ways-deviation')?.textContent).toBe(expectedMessage)

            const suggestion: Suggestion = {
                route: {
                    coords: [A, B, C],
                    distance: 50_000,
                    ascend: 100,
                    descend: 100,
                    surface: {},
                    stops: [],
                    facts,
                },
                points: [],
                heading: 90,
            }
            act(() => {
                root.render(
                    <FindPanel
                        type={rideType('tour')}
                        ways={ways}
                        start={[15.0, 47.0]}
                        shape="loop"
                        length={[45, 55]}
                        ascend={[0, Infinity]}
                        windOpt={false}
                        searchWind={null}
                        searching={false}
                        progress={null}
                        searchError=""
                        suggestions={[suggestion]}
                        missed={false}
                        selected={null}
                        suggestionMeta={[{ seconds: 7200, windNote: '' }]}
                        onLocate={vi.fn()}
                        onShape={vi.fn()}
                        onLength={vi.fn()}
                        onAscend={vi.fn()}
                        onToggleWind={vi.fn()}
                        onFind={vi.fn()}
                        onCancel={vi.fn()}
                        onChoose={vi.fn()}
                    />,
                )
            })
            const text = host.querySelector('.found .ways-deviation')?.textContent
            expect(text).toContain(expectedPanel)
            expect(text).not.toContain('0 %')
        },
    )

    it.each(['bikeonly', 'side'] as const)('shows no deviation in FindPanel for a fully matching %s route', ways => {
        const clean = {
            paved: 1,
            unpaved: 0,
            network: 0,
            busy: 0,
            main: 0,
            cycleway: 1,
            climbPerKm: 5,
            turnsPerKm: 1,
        }
        expect(waysDeviation(ways, clean)).toBeNull()

        const suggestion: Suggestion = {
            route: {
                coords: [A, B, C],
                distance: 50_000,
                ascend: 100,
                descend: 100,
                surface: {},
                stops: [],
                facts: clean,
            },
            points: [],
            heading: 90,
        }
        act(() => {
            root.render(
                <FindPanel
                    type={rideType('tour')}
                    ways={ways}
                    start={[15.0, 47.0]}
                    shape="loop"
                    length={[45, 55]}
                    ascend={[0, Infinity]}
                    windOpt={false}
                    searchWind={null}
                    searching={false}
                    progress={null}
                    searchError=""
                    suggestions={[suggestion]}
                    missed={false}
                    selected={null}
                    suggestionMeta={[{ seconds: 7200, windNote: '' }]}
                    onLocate={vi.fn()}
                    onShape={vi.fn()}
                    onLength={vi.fn()}
                    onAscend={vi.fn()}
                    onToggleWind={vi.fn()}
                    onFind={vi.fn()}
                    onCancel={vi.fn()}
                    onChoose={vi.fn()}
                />,
            )
        })
        expect(host.querySelector('.found .ways-deviation')).toBeNull()
    })
})
