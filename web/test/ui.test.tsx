// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildProfile, findClimbs, rideTimes } from '../src/lib/profile'
import RouteHero from '../src/ui/RouteHero'
import SyncStatus from '../src/ui/SyncStatus'
import Tours from '../src/ui/Tours'
import { ExportButtons } from '../src/ui/bits'
import { PlaceSearch, PointList } from '../src/ui/planner/Controls'
import { route, tour } from './helpers'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root

beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    // Stub ResizeObserver for RouteHero in jsdom
    vi.stubGlobal(
        'ResizeObserver',
        class {
            cb: ResizeObserverCallback
            constructor(cb: ResizeObserverCallback) {
                this.cb = cb
            }
            observe() {
                this.cb([{ contentRect: { width: 800 } } as ResizeObserverEntry], this as unknown as ResizeObserver)
            }
            disconnect() {}
            unobserve() {}
        },
    )
})

afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
})

describe('place search', () => {
    afterEach(() => {
        vi.useRealTimers()
    })

    const debounce = () =>
        act(() => {
            vi.advanceTimersByTime(280)
        })

    function renderSearch() {
        vi.useFakeTimers()
        const onPick = vi.fn()
        const replies: ((name: string) => void)[] = []
        // Let even an aborted request finish, as if its response was already on the way.
        vi.stubGlobal(
            'fetch',
            () =>
                new Promise(resolve => {
                    replies.push(name => {
                        const features = [{ geometry: { coordinates: [15, 47] }, properties: { name } }]
                        resolve({ ok: true, json: async () => ({ features }) })
                    })
                }),
        )
        act(() => root.render(<PlaceSearch bias={() => [15, 47]} onPick={onPick} />))
        const input = host.querySelector('input[type="search"]') as HTMLInputElement
        const type = (value: string) =>
            act(() => {
                const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
                set.call(input, value)
                input.dispatchEvent(new Event('input', { bubbles: true }))
            })
        const enter = () =>
            act(() => {
                input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
            })
        return { onPick, replies, type, enter }
    }

    it('removes old buttons and ignores Enter during debounce and while waiting', async () => {
        const { type, enter, onPick, replies } = renderSearch()
        type('Graz')
        debounce()
        await act(async () => replies[0]('Graz'))
        expect(host.querySelector('.place-results button')?.textContent).toBe('Graz')

        type('Wien')
        expect.soft(host.querySelector('.place-results button')).toBeNull()
        enter()
        expect(onPick).not.toHaveBeenCalled()
        debounce()
        enter()
        expect(onPick).not.toHaveBeenCalled()
        await act(async () => replies[1]('Wien'))
        enter()
        expect(onPick).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'Wien' }))
    })

    it('keeps only the latest place selectable when responses arrive in reverse order', async () => {
        const { type, onPick, replies } = renderSearch()
        type('Graz')
        debounce()
        type('Wien')
        debounce()
        await act(async () => replies[1]('Wien'))
        await act(async () => replies[0]('Graz'))
        const buttons = host.querySelectorAll<HTMLButtonElement>('.place-results button')
        expect(buttons).toHaveLength(1)
        act(() => buttons[0].click())
        expect(onPick).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'Wien' }))
    })
})

describe('UI component flows', () => {
    it('filters, sorts, and inline-renames tours in Tours.tsx', async () => {
        const onChange = vi.fn().mockResolvedValue(true)
        const t1 = tour({
            id: 't1',
            name: 'Gollersattel Runde',
            createdAt: '2026-12-20T10:00:00Z',
            route: route({ distance: 45_000, ascend: 900, placeNames: { '15.5,47.2': 'Gollersattel' } }),
        })
        const t2 = tour({
            id: 't2',
            name: 'Flache Mur-Runde',
            createdAt: '2026-12-22T10:00:00Z',
            route: route({ distance: 80_000, ascend: 200 }),
            rides: ['2026-12-22'],
        })

        act(() => {
            root.render(
                <Tours
                    tours={[t2, t1]}
                    onChange={onChange}
                    onImport={vi.fn()}
                    onDelete={vi.fn()}
                    onOpen={vi.fn()}
                    notify={vi.fn()}
                />,
            )
        })
        expect(host.querySelectorAll('.tour')).toHaveLength(2)

        // Filter by search query matching cached pass name
        const search = host.querySelector('input[type="search"]') as HTMLInputElement
        act(() => {
            const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
            set.call(search, 'goller')
            search.dispatchEvent(new Event('input', { bubbles: true }))
        })
        expect(host.querySelectorAll('.tour')).toHaveLength(1)
        expect(host.textContent).toContain('Gollersattel Runde')

        // Open inline rename & submit
        const renameBtn = host.querySelector('button[title="Umbenennen"]') as HTMLButtonElement
        act(() => renameBtn.click())
        const renameInput = host.querySelector('.rename-form input') as HTMLInputElement
        expect(renameInput).toBeTruthy()
        act(() => {
            const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
            set.call(renameInput, 'Gollersattel Classic')
            renameInput.dispatchEvent(new Event('input', { bubbles: true }))
        })
        await act(async () => {
            ;(host.querySelector('.rename-form') as HTMLFormElement).dispatchEvent(
                new Event('submit', { bubbles: true, cancelable: true }),
            )
        })
        const [id, change] = onChange.mock.calls[0]
        expect(id).toBe('t1')
        // the change applies to the stored tour, so a ride from another tab stays
        expect(change({ ...t1, rides: ['2026-12-01'] })).toMatchObject({
            name: 'Gollersattel Classic',
            rides: ['2026-12-01'],
        })
    })

    it('exports without submitting the form around it', () => {
        const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault())
        vi.stubGlobal('open', vi.fn())
        URL.createObjectURL = vi.fn(() => 'blob:x')
        URL.revokeObjectURL = vi.fn()
        // the click on the download link would navigate, which jsdom cannot do
        const follow = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
        act(() => {
            root.render(
                <form onSubmit={onSubmit}>
                    <ExportButtons name="Test" route={route()} notify={vi.fn()} />
                </form>,
            )
        })
        const buttons = host.querySelectorAll('button')
        expect(buttons.length).toBeGreaterThanOrEqual(3)
        act(() => {
            for (const b of buttons) b.click()
        })
        expect(follow).toHaveBeenCalled()
        expect(onSubmit).not.toHaveBeenCalled()
        follow.mockRestore()
    })

    it('shows active Cloudflare Access user in SyncStatus popover', () => {
        act(() => {
            root.render(
                <SyncStatus
                    status={{ mode: 'ok', message: '', lastSync: '14:30', user: 'stefan@example.com' }}
                    token=""
                    onToken={vi.fn()}
                    onSync={vi.fn()}
                />,
            )
        })
        const trigger = host.querySelector('.sync-btn') as HTMLButtonElement
        act(() => trigger.click())
        expect(host.querySelector('.sync-pop')?.textContent).toContain('stefan@example.com')
    })

    it('renders RouteHero warning markers as sibling buttons outside the SVG slider (clean ARIA)', () => {
        const r = route({
            distance: 20_000,
            coords: [
                [15.4, 47.1, 400],
                [15.45, 47.15, 1318],
                [15.5, 47.1, 450],
            ],
        })
        const profile = buildProfile(r.coords, r.distance)
        const analysis = {
            profile,
            climbs: findClimbs(profile),
            times: rideTimes(profile, { ftp: 200, weight: 75 }, 0.72, 0.004),
        }
        const onPosition = vi.fn()

        act(() => {
            root.render(
                <RouteHero
                    analysis={analysis}
                    typeId="huegelig"
                    height={360}
                    position={null}
                    onPosition={onPosition}
                    warnings={[
                        {
                            id: 'snow-1',
                            source: 'weather',
                            severity: 'danger',
                            title: 'Schnee am höchsten Punkt (1318 m): ca. 24 cm',
                            detail: 'Aktuell 4 °C',
                            point: [15.45, 47.15],
                            at: Math.floor(profile.position.length / 2),
                        },
                    ]}
                />,
            )
        })
        // No interactive role="button" nested inside role="slider"
        expect(host.querySelector('svg[role="slider"] [role="button"]')).toBeNull()
        const hitBtn = host.querySelector('.hero-warning-hit') as HTMLButtonElement
        expect(hitBtn).toBeTruthy()
        act(() => hitBtn.click())
        expect(onPosition).toHaveBeenCalled()
        expect(host.querySelector('.hero-warning-tip')?.textContent).toContain('Schnee am höchsten Punkt')
    })

    it('draws long routes with fewer points than it analyses', () => {
        // about 150 km
        const profile = buildProfile([
            [15, 47, 400],
            [17, 47, 900],
        ])
        act(() => {
            root.render(
                <RouteHero
                    analysis={{ profile, climbs: [], times: profile.elevation.map((_, i) => i) }}
                    typeId="huegelig"
                    height={360}
                    position={null}
                    onPosition={vi.fn()}
                />,
            )
        })
        expect(profile.elevation.length).toBeGreaterThan(7000)
        const points = host.querySelector('.hero-road')!.getAttribute('d')!.split('L')
        expect(points.length).toBeLessThanOrEqual(601)
    })

    it('keeps climb markings on the road when their ends fall between drawn samples', () => {
        // 7500 samples are drawn every 13th; the climb runs from sample 5 to the summit at 125
        const elevation = Array.from({ length: 7500 }, (_, i) =>
            i <= 125 ? 400 + Math.max(0, i - 5) : Math.max(400, 520 - (i - 125)),
        )
        const profile = { step: 20, elevation, position: elevation.map((): [number, number] => [15, 47]) }
        const climbs = [{ from: 5, to: 125, gain: 120, length: 2400, grade: 5 }]
        act(() => {
            root.render(
                <RouteHero
                    analysis={{ profile, climbs, times: elevation.map((_, i) => i) }}
                    typeId="huegelig"
                    height={360}
                    position={null}
                    onPosition={vi.fn()}
                />,
            )
        })
        const road = host.querySelector('.hero-road')!.getAttribute('d')!
        const climb = host.querySelector('.hero-climb')!.getAttribute('d')!.slice(1)
        // both ends plus the regular samples 13, 26, ... 117
        expect(climb.split('L')).toHaveLength(11)
        expect(road).toContain(climb)
    })

    it('supports keyboard reordering in PointList', () => {
        const onReorder = vi.fn()
        act(() => {
            root.render(
                <PointList
                    strokes={[[[15.4, 47.1]], [[15.5, 47.2]], [[15.6, 47.3]]]}
                    onRemove={vi.fn()}
                    onReorder={onReorder}
                />,
            )
        })
        const handles = host.querySelectorAll<HTMLButtonElement>('.point-handle')
        expect(handles).toHaveLength(3)
        act(() => {
            handles[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
        })
        expect(onReorder).toHaveBeenCalledWith(1, 0)

        const downBtns = host.querySelectorAll<HTMLButtonElement>('button[title="Nach unten"]')
        expect(downBtns).toHaveLength(3)
        expect(downBtns[2].disabled).toBe(true)
        act(() => downBtns[0].click())
        expect(onReorder).toHaveBeenCalledWith(0, 1)
    })

    it('keeps keyboard focus on the moved waypoint across re-renders', () => {
        const a: [number, number][] = [[15.4, 47.1]]
        const b: [number, number][] = [[15.5, 47.2]]
        const c: [number, number][] = [[15.6, 47.3]]
        const names = new Map([
            [a, 'A'],
            [b, 'B'],
            [c, 'C'],
        ])
        let strokes = [a, b, c]
        const render = () =>
            root.render(
                <PointList
                    strokes={strokes}
                    stops={strokes.map((s, i) => ({ point: s[0], name: names.get(s)!, at: i * 1000 }))}
                    onRemove={vi.fn()}
                    onReorder={(from, to) => {
                        const next = [...strokes]
                        const [item] = next.splice(from, 1)
                        next.splice(to, 0, item)
                        strokes = next
                        render()
                    }}
                />,
            )

        const order = () => [...host.querySelectorAll('.points > li b')].map(el => el.textContent)
        const handles = () => host.querySelectorAll<HTMLButtonElement>('.point-handle')
        const press = (key: 'ArrowUp' | 'ArrowDown') => {
            const active = document.activeElement as HTMLButtonElement
            act(() => {
                active.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
            })
        }

        act(render)
        act(() => handles()[0].focus())
        expect(document.activeElement).toBe(handles()[0])

        press('ArrowDown')
        expect(order()).toEqual(['B', 'A', 'C'])
        expect(document.activeElement).toBe(handles()[1])
        expect(document.activeElement?.getAttribute('aria-label')).toContain('Punkt 2 (A)')

        press('ArrowDown')
        expect(order()).toEqual(['B', 'C', 'A'])
        expect(document.activeElement).toBe(handles()[2])
        expect(document.activeElement?.getAttribute('aria-label')).toContain('Ziel (A)')

        press('ArrowUp')
        expect(order()).toEqual(['B', 'A', 'C'])
        expect(document.activeElement).toBe(handles()[1])
        expect(document.activeElement?.getAttribute('aria-label')).toContain('Punkt 2 (A)')

        press('ArrowUp')
        expect(order()).toEqual(['A', 'B', 'C'])
        expect(document.activeElement).toBe(handles()[0])
        expect(document.activeElement?.getAttribute('aria-label')).toContain('Start (A)')
    })

    it('keeps keyboard focus on the moved waypoint when stroke references are recreated', () => {
        const nameByCoord = new Map([
            ['15.4,47.1', 'A'],
            ['15.5,47.2', 'B'],
            ['15.6,47.3', 'C'],
        ])
        let strokes: [number, number][][] = [[[15.4, 47.1]], [[15.5, 47.2]], [[15.6, 47.3]]]
        const stopName = (s: [number, number][]) => nameByCoord.get(`${s[0][0]},${s[0][1]}`)!
        const render = () =>
            root.render(
                <PointList
                    strokes={strokes}
                    stops={strokes.map((s, i) => ({ point: s[0], name: stopName(s), at: i * 1000 }))}
                    onRemove={vi.fn()}
                    onReorder={(from, to) => {
                        const next = [...strokes]
                        const [item] = next.splice(from, 1)
                        next.splice(to, 0, item)
                        strokes = next.map(s => s.map(([lng, lat]): [number, number] => [lng, lat]))
                        render()
                    }}
                />,
            )

        const order = () => [...host.querySelectorAll('.points > li b')].map(el => el.textContent)
        const handles = () => host.querySelectorAll<HTMLButtonElement>('.point-handle')
        const press = (key: 'ArrowUp' | 'ArrowDown') => {
            const active = document.activeElement as HTMLButtonElement
            act(() => {
                active.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
            })
        }

        act(render)
        act(() => handles()[0].focus())
        expect(document.activeElement).toBe(handles()[0])

        press('ArrowDown')
        expect(order()).toEqual(['B', 'A', 'C'])
        expect(document.activeElement).toBe(handles()[1])
        expect(document.activeElement?.getAttribute('aria-label')).toContain('Punkt 2 (A)')

        press('ArrowDown')
        expect(order()).toEqual(['B', 'C', 'A'])
        expect(document.activeElement).toBe(handles()[2])
        expect(document.activeElement?.getAttribute('aria-label')).toContain('Ziel (A)')

        press('ArrowUp')
        expect(order()).toEqual(['B', 'A', 'C'])
        expect(document.activeElement).toBe(handles()[1])
        expect(document.activeElement?.getAttribute('aria-label')).toContain('Punkt 2 (A)')

        press('ArrowUp')
        expect(order()).toEqual(['A', 'B', 'C'])
        expect(document.activeElement).toBe(handles()[0])
        expect(document.activeElement?.getAttribute('aria-label')).toContain('Start (A)')
    })
})

it('keeps a pending guest invitation ahead of passive status checks, then honours revocation', async () => {
    const { GuestGate } = await import('../src/ui/Guests')
    const pending = Promise.withResolvers<Response>()
    const fetcher = vi
        .fn()
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValue(new Response(null, { status: 403 }))
    vi.stubGlobal('fetch', fetcher)
    await act(async () => root.render(<GuestGate initialKey="test">Planer</GuestGate>))
    const refresh = () => document.dispatchEvent(new Event('visibilitychange'))
    await act(async () => {
        refresh()
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
    await act(async () => pending.resolve(Response.json({ expires: Date.now() + 60000 })))
    expect(host.textContent).toContain('Planer')
    await act(async () => {
        refresh()
    })
    expect(host.textContent).toContain('gültigen Einladungslink')
})

it('opens a restored stop by name and tolerates missing coordinates in a legacy local record', async () => {
    const { parseBackup, toBackup } = await import('../src/lib/store')
    const [restored] = parseBackup(
        toBackup([tour({ route: route({ stops: [{ point: [15, 47], name: 'Graz', at: 0 }] }) })]),
    )
    const render = () =>
        act(() => {
            root.render(<PointList strokes={restored.strokes} stops={restored.route.stops} onRemove={vi.fn()} />)
        })
    render()
    expect(host.textContent).toContain('Graz')
    restored.route.stops = [{} as NonNullable<typeof restored.route.stops>[number]]
    render()
    expect(host.textContent).toContain('Start')
})
