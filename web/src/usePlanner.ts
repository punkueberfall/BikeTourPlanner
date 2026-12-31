import simplify from '@turf/simplify'
import { lineString } from '@turf/helpers'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { fetchRoute, RoutingError, serverReady, type Point2, type Point3, type Route } from './lib/routing'
import {
    bendFreehandStrokes,
    isFreehand,
    planSketch,
    reorderStrokes,
    routeInsertIndex,
    type Stroke,
} from './lib/sketch'
import type { WaysId } from './lib/rideTypes'
import { accountKey, dropEmptyStrokes, loadSyncUser, privateKey, storedWays, type Tour } from './lib/store'

export interface Plan {
    strokes: Stroke[]
    fidelity: number
    ways: WaysId
    typeId: string
    name: string
    /** the saved tour this plan came from */
    tourId: string | null
}

export interface HistoryEntry {
    strokes: Stroke[]
    name?: string
    tourId?: string | null
}

export interface PlannerState extends Plan {
    /** the account this plan belongs to; empty without one */
    owner: string
    /** changes whenever the plan of another account replaces this one */
    epoch: number
    route: Route | null
    routing: boolean
    error: string
    offline: boolean
    past: HistoryEntry[]
    future: HistoryEntry[]
    /** changes whenever the map should zoom to the route */
    fit: number
}

const EMPTY: Plan = { strokes: [], fidelity: 55, ways: 'any', typeId: 'tour', name: '', tourId: null }
const MAX_UNDO = 50
const DRAFT_DEBOUNCE_MS = 250

function loadDraft(owner: string): Plan & { route: Route | null } {
    try {
        const draft = JSON.parse(localStorage.getItem(privateKey('draft', owner)) ?? 'null')
        return {
            ...EMPTY,
            route: null,
            ...(Array.isArray(draft?.strokes) && {
                ...draft,
                strokes: dropEmptyStrokes(draft.strokes),
                ways: storedWays(draft),
            }),
        }
    } catch {
        return { ...EMPTY, route: null }
    }
}

/** The stored draft of the current account, without any history. */
const openDraft = (epoch: number): PlannerState => {
    const owner = loadSyncUser()
    const draft = loadDraft(owner)
    const current = loadSyncUser()
    return {
        ...(owner === current ? draft : loadDraft(current)),
        owner: current,
        epoch,
        routing: false,
        error: '',
        offline: false,
        past: [],
        future: [],
        fit: 1,
    }
}

/** A finished track as one drawn line, so that suggestions and imports can be edited like a sketch. */
export function trackToStroke(coords: Point3[]): Stroke {
    const line = simplify(lineString(coords.map(c => [c[0], c[1]])), { tolerance: 0.0002 })
    return line.geometry.coordinates as Point2[]
}

function writeDraft(s: PlannerState) {
    const { strokes, fidelity, ways, typeId, name, tourId, route } = s
    try {
        const draft = JSON.stringify({ strokes, fidelity, ways, typeId, name, tourId, route })
        localStorage.setItem(privateKey('draft', s.owner), draft)
    } catch {
        // the draft is a convenience; saved tours live in IndexedDB
    }
}

const pushHistory = (past: HistoryEntry[], entry: HistoryEntry) =>
    past.length >= MAX_UNDO ? [...past.slice(past.length - MAX_UNDO + 1), entry] : [...past, entry]

const snapshotOf = (s: Plan): HistoryEntry => ({ strokes: s.strokes, name: s.name, tourId: s.tourId })

export function usePlanner() {
    const [state, setState] = useState(() => openDraft(0))
    const latest = useRef(state)
    const running = useRef<AbortController>(undefined)
    const timer = useRef(0)
    const draftTimer = useRef(0)

    const scheduleDraft = useCallback((immediate = false) => {
        window.clearTimeout(draftTimer.current)
        const write = () => {
            draftTimer.current = 0
            writeDraft(latest.current)
        }
        if (immediate) write()
        else draftTimer.current = window.setTimeout(write, DRAFT_DEBOUNCE_MS)
    }, [])

    const apply = useCallback(
        (patch: Partial<PlannerState>, immediateDraft = false) => {
            latest.current = { ...latest.current, ...patch }
            setState(latest.current)
            scheduleDraft(immediateDraft)
        },
        [scheduleDraft],
    )

    const compute = useCallback(
        (delay = 0, fit = false, patch?: Partial<PlannerState>) => {
            window.clearTimeout(timer.current)
            running.current?.abort()
            const { strokes, fidelity, ways, typeId } = { ...latest.current, ...patch }
            const request = planSketch(strokes, fidelity, typeId, ways)
            if (!request) {
                running.current = undefined
                return apply({ ...patch, route: null, routing: false, error: '', offline: false }, true)
            }
            const controller = new AbortController()
            running.current = controller
            const writeNow = !!latest.current.route || patch?.strokes !== undefined
            apply({ ...patch, route: null, routing: true, error: '' }, writeNow)
            timer.current = window.setTimeout(async () => {
                try {
                    const route = await fetchRoute(request, controller.signal)
                    if (controller.signal.aborted) return
                    apply({ route, routing: false, offline: false, fit: latest.current.fit + (fit ? 1 : 0) }, true)
                } catch (e) {
                    if (controller.signal.aborted) return
                    const known = e instanceof RoutingError
                    apply(
                        {
                            routing: false,
                            error: known ? e.message : 'Die Strecke konnte nicht berechnet werden.',
                            offline: known && e.offline,
                        },
                        true,
                    )
                }
            }, delay)
        },
        [apply],
    )

    /** Once another account is signed in, its own draft replaces the plan, the undo history and running requests. */
    const adopt = useCallback(() => {
        const { owner, epoch } = latest.current
        const user = loadSyncUser()
        if (user === owner) return
        if (!owner && !accountKey(user)) {
            // the first sign-in takes over what was planned without an account
            latest.current = { ...latest.current, owner: user }
            setState(latest.current)
            return
        }
        // only a change that still waits: another tab may have written a newer draft of the old account
        if (draftTimer.current) scheduleDraft(true)
        window.clearTimeout(timer.current)
        running.current?.abort()
        running.current = undefined
        latest.current = openDraft(epoch + 1)
        setState(latest.current)
        if (latest.current.strokes.length && !latest.current.route) compute(0, true)
    }, [compute, scheduleDraft])

    // after every render, because a sync in this tab changes the account too; before painting the old plan again
    useLayoutEffect(adopt)
    useEffect(() => {
        /** Only fires for changes of other tabs. */
        const onStorage = (e: StorageEvent) => {
            if (e.key === 'sync-user') adopt()
        }
        window.addEventListener('storage', onStorage)
        return () => window.removeEventListener('storage', onStorage)
    }, [adopt])

    // finish the draft of the last visit; flush pending draft before page leaves
    useEffect(() => {
        if (latest.current.strokes.length && !latest.current.route) compute(0, true)
        const flush = () => {
            window.clearTimeout(draftTimer.current)
            writeDraft(latest.current)
        }
        window.addEventListener('pagehide', flush)
        return () => {
            window.removeEventListener('pagehide', flush)
            window.clearTimeout(timer.current)
            window.clearTimeout(draftTimer.current)
            running.current?.abort()
        }
    }, [compute])

    // while the routing server is down, look for it so that planning continues by itself
    useEffect(() => {
        if (!state.offline) return
        let active = true
        let checking = false
        const probe = window.setInterval(async () => {
            if (checking || latest.current.routing || !latest.current.offline) return
            // A readiness check can outlive an edit and the edited plan's first request.
            const attempt = running.current
            checking = true
            const ready = await serverReady()
            checking = false
            if (ready && active && attempt === running.current) compute()
        }, 5000)
        return () => {
            active = false
            window.clearInterval(probe)
        }
    }, [state.offline, compute])

    /** The caller, such as a late answer or a toast, comes from a render that showed the plan of another account. */
    const stale = () => state.epoch !== latest.current.epoch

    const setStrokes = (strokes: Stroke[], extra?: Partial<Plan>) => {
        if (stale()) return
        compute(0, false, {
            strokes,
            ...extra,
            past: pushHistory(latest.current.past, snapshotOf(latest.current)),
            future: [],
        })
    }

    /** Shows a finished route as is; it is only recalculated once the user edits it. */
    const show = (plan: Partial<Plan>, route: Route) => {
        if (stale()) return
        window.clearTimeout(timer.current)
        running.current?.abort()
        running.current = undefined
        apply(
            {
                ...plan,
                past: plan.strokes ? pushHistory(latest.current.past, snapshotOf(latest.current)) : latest.current.past,
                future: [],
                route,
                routing: false,
                error: '',
                offline: false,
                fit: latest.current.fit + 1,
            },
            true,
        )
    }

    return {
        state,
        addStroke: (stroke: Stroke) => setStrokes([...latest.current.strokes, stroke]),
        reopen: (line: Stroke) => setStrokes([line]),
        removePoint: (index: number) => {
            if (latest.current.strokes[index]) setStrokes(latest.current.strokes.filter((_, i) => i !== index))
        },
        /** Moves a tapped point; the start of a closed loop takes its end along. */
        movePoint: (index: number, to: Point2) => {
            const { strokes } = latest.current
            if (strokes[index]?.length !== 1) return
            const [from] = strokes[index]
            setStrokes(strokes.map(s => (s.length === 1 && s[0][0] === from[0] && s[0][1] === from[1] ? [to] : s)))
        },
        /** Reorders waypoints in the point list (drag-and-drop or keyboard). */
        reorderPoint: (from: number, to: number) => {
            const next = reorderStrokes(latest.current.strokes, from, to)
            if (next !== latest.current.strokes) setStrokes(next)
        },
        /** Inserts a new waypoint (tap mode) or smoothly bends a freehand/suggested route when dragging the yellow route line. */
        dragRoute: (origin: Point2, to: Point2) => {
            const { strokes, route } = latest.current
            if (!route || !strokes.length) return
            if (isFreehand(strokes)) {
                setStrokes(bendFreehandStrokes(strokes, origin, to))
                return
            }
            const at = routeInsertIndex(route.coords, route.stops, strokes, origin)
            const next = [...strokes]
            next.splice(at, 0, [to])
            setStrokes(next)
        },
        reverse: () => setStrokes([...latest.current.strokes].reverse().map(s => [...s].reverse())),
        clear: () => setStrokes([], { tourId: null, name: '' }),
        undo: () => {
            const { past, future } = latest.current
            if (!past.length || stale()) return
            const prev = past[past.length - 1]
            compute(0, false, {
                strokes: prev.strokes,
                ...(prev.name !== undefined ? { name: prev.name } : {}),
                ...(prev.tourId !== undefined ? { tourId: prev.tourId } : {}),
                past: past.slice(0, -1),
                future: [snapshotOf(latest.current), ...future].slice(0, MAX_UNDO),
            })
        },
        redo: () => {
            const { past, future } = latest.current
            if (!future.length || stale()) return
            const next = future[0]
            compute(0, false, {
                strokes: next.strokes,
                ...(next.name !== undefined ? { name: next.name } : {}),
                ...(next.tourId !== undefined ? { tourId: next.tourId } : {}),
                past: pushHistory(past, snapshotOf(latest.current)),
                future: future.slice(1),
            })
        },
        setFidelity: (fidelity: number) => {
            if (stale()) return
            compute(120, false, { fidelity })
        },
        setType: (typeId: string) => {
            if (stale()) return
            compute(0, false, { typeId })
        },
        setWays: (ways: WaysId) => {
            if (stale()) return
            compute(0, false, { ways })
        },
        setName: (name: string) => {
            if (!stale()) apply({ name })
        },
        setPlaceNames: (placeNames: Record<string, string>) => {
            if (!latest.current.route || stale()) return
            apply({ route: { ...latest.current.route, placeNames } })
        },
        saved: (tour: Tour) => {
            if (!stale()) apply({ tourId: tour.id, name: tour.name }, true)
        },
        retry: () => {
            if (!stale() && latest.current.error && !latest.current.routing) compute()
        },
        showSuggestion: (route: Route) =>
            show({ strokes: [trackToStroke(route.coords)], fidelity: 90, name: '', tourId: null }, route),
        showTour: (t: Tour) =>
            show(
                {
                    strokes: dropEmptyStrokes(t.strokes),
                    fidelity: t.fidelity,
                    ways: storedWays(t),
                    typeId: t.typeId,
                    name: t.name,
                    tourId: t.id,
                },
                t.route,
            ),
    }
}

export type Planner = ReturnType<typeof usePlanner>
