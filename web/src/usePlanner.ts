import simplify from '@turf/simplify'
import { lineString } from '@turf/helpers'
import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchRoute, RoutingError, type Corridor, type Point2, type Point3, type Route } from './lib/routing'
import { planSketch, type Stroke } from './lib/sketch'
import type { WaysId } from './lib/rideTypes'
import { storedWays, type Tour } from './lib/store'

export interface Plan {
    strokes: Stroke[]
    fidelity: number
    ways: WaysId
    typeId: string
    name: string
    /** the saved tour this plan came from */
    tourId: string | null
}

export interface PlannerState extends Plan {
    route: Route | null
    corridor: Corridor | null
    routing: boolean
    error: string
    offline: boolean
    past: Stroke[][]
    future: Stroke[][]
    /** changes whenever the map should zoom to the route */
    fit: number
}

const EMPTY: Plan = { strokes: [], fidelity: 55, ways: 'any', typeId: 'tour', name: '', tourId: null }

function loadDraft(): Plan & { route: Route | null } {
    try {
        const draft = JSON.parse(localStorage.getItem('draft') ?? 'null')
        return { ...EMPTY, route: null, ...(Array.isArray(draft?.strokes) && { ...draft, ways: storedWays(draft) }) }
    } catch {
        return { ...EMPTY, route: null }
    }
}

/** A finished track as one drawn line, so that suggestions and imports can be edited like a sketch. */
export function trackToStroke(coords: Point3[]): Stroke {
    const line = simplify(lineString(coords.map(c => [c[0], c[1]])), { tolerance: 0.0002 })
    return line.geometry.coordinates as Point2[]
}

export function usePlanner() {
    const [state, setState] = useState<PlannerState>(() => ({
        ...loadDraft(),
        corridor: null,
        routing: false,
        error: '',
        offline: false,
        past: [],
        future: [],
        fit: 1,
    }))
    const latest = useRef(state)
    const running = useRef<AbortController>(undefined)
    const timer = useRef(0)

    const apply = useCallback((patch: Partial<PlannerState>) => {
        latest.current = { ...latest.current, ...patch }
        setState(latest.current)
        const { strokes, fidelity, ways, typeId, name, tourId, routing, error } = latest.current
        // while routing or after an error the route does not belong to the strokes
        const route = routing || error ? null : latest.current.route
        try {
            localStorage.setItem('draft', JSON.stringify({ strokes, fidelity, ways, typeId, name, tourId, route }))
        } catch {
            // the draft is a convenience; saved tours live in IndexedDB
        }
    }, [])

    const compute = useCallback(
        (delay = 0, fit = false) => {
            window.clearTimeout(timer.current)
            running.current?.abort()
            const { strokes, fidelity, ways, typeId } = latest.current
            const request = planSketch(strokes, fidelity, typeId, ways)
            if (!request) return apply({ route: null, corridor: null, routing: false, error: '' })
            const controller = new AbortController()
            running.current = controller
            apply({ corridor: request.corridor?.area ?? null, routing: true, error: '' })
            timer.current = window.setTimeout(async () => {
                try {
                    const route = await fetchRoute(request, controller.signal)
                    if (controller.signal.aborted) return
                    apply({ route, routing: false, offline: false, fit: latest.current.fit + (fit ? 1 : 0) })
                } catch (e) {
                    if (controller.signal.aborted) return
                    const known = e instanceof RoutingError
                    // without a server the last route stays useful; a failed request makes it wrong
                    apply({
                        routing: false,
                        error: known ? e.message : 'Die Strecke konnte nicht berechnet werden.',
                        offline: known && e.offline,
                        ...(known && e.offline ? {} : { route: null }),
                    })
                }
            }, delay)
        },
        [apply],
    )

    // finish the draft of the last visit; a stored route is shown as it was, also without the server
    useEffect(() => {
        if (latest.current.strokes.length && !latest.current.route) compute(0, true)
        return () => {
            window.clearTimeout(timer.current)
            running.current?.abort()
        }
    }, [compute])

    const setStrokes = (strokes: Stroke[]) => {
        apply({ strokes, past: [...latest.current.past, latest.current.strokes], future: [] })
        compute()
    }

    /** Shows a finished route as is; it is only recalculated once the user edits it. */
    const show = (plan: Partial<Plan>, route: Route) => {
        window.clearTimeout(timer.current)
        running.current?.abort()
        apply({
            ...plan,
            past: plan.strokes ? [...latest.current.past, latest.current.strokes] : latest.current.past,
            future: [],
            route,
            corridor: null,
            routing: false,
            error: '',
            fit: latest.current.fit + 1,
        })
    }

    return {
        state,
        addStroke: (stroke: Stroke) => setStrokes([...latest.current.strokes, stroke]),
        removePoint: (index: number) => setStrokes(latest.current.strokes.filter((_, i) => i !== index)),
        /** Moves a tapped point; the start of a closed loop takes its end along. */
        movePoint: (index: number, to: Point2) => {
            const { strokes } = latest.current
            const [from] = strokes[index]
            setStrokes(strokes.map(s => (s.length === 1 && s[0][0] === from[0] && s[0][1] === from[1] ? [to] : s)))
        },
        reverse: () => setStrokes([...latest.current.strokes].reverse().map(s => [...s].reverse())),
        clear: () => {
            setStrokes([])
            apply({ tourId: null, name: '' })
        },
        undo: () => {
            const { past, future, strokes } = latest.current
            if (!past.length) return
            apply({ strokes: past[past.length - 1], past: past.slice(0, -1), future: [strokes, ...future] })
            compute()
        },
        redo: () => {
            const { past, future, strokes } = latest.current
            if (!future.length) return
            apply({ strokes: future[0], past: [...past, strokes], future: future.slice(1) })
            compute()
        },
        setFidelity: (fidelity: number) => {
            apply({ fidelity })
            compute(120)
        },
        setType: (typeId: string) => {
            apply({ typeId })
            compute()
        },
        setWays: (ways: WaysId) => {
            apply({ ways })
            compute()
        },
        setName: (name: string) => apply({ name }),
        saved: (tour: Tour) => apply({ tourId: tour.id, name: tour.name }),
        retry: () => compute(),
        showSuggestion: (route: Route) =>
            show({ strokes: [trackToStroke(route.coords)], fidelity: 90, name: '', tourId: null }, route),
        showTour: (t: Tour) =>
            show({ strokes: t.strokes, fidelity: t.fidelity, ways: storedWays(t), typeId: t.typeId, name: t.name, tourId: t.id }, t.route),
    }
}

export type Planner = ReturnType<typeof usePlanner>
