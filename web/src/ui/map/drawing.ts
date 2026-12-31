import type { Feature, FeatureCollection, LineString } from 'geojson'
import type { GeoJSONSource, Map as MapLibre } from 'maplibre-gl'
import { metres, type Point2, type Point3, type Stop } from '../../lib/routing'
import { bendFreehandStrokes, isFreehand, routeInsertIndex, type Stroke } from '../../lib/sketch'

/** a finger shakes more than a mouse */
const TAP_PIXELS = { mouse: 6, touch: 14 }
/** how close to a point counts as touching it */
const GRAB_PIXELS = { mouse: 12, touch: 22 }
/** Closing a loop should be easier than grabbing a specific waypoint. */
const LOOP_PIXELS = { mouse: 19, touch: 38 }
/** how close to the yellow route line counts as grabbing it to insert a via point */
const ROUTE_GRAB_PIXELS = { mouse: 10, touch: 18 }

export const collection = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features })

export const lineOf = (coordinates: number[][], properties = {}): Feature<LineString> => ({
    type: 'Feature',
    properties,
    geometry: { type: 'LineString', coordinates },
})

export function showStrokes(m: MapLibre | null, strokes: Stroke[]) {
    const show = (id: string, features: Feature[]) =>
        (m?.getSource(id) as GeoJSONSource | undefined)?.setData(collection(features))
    const line = strokes.flat()
    show('sketch', line.length > 1 ? [lineOf(line, { freehand: strokes.some(s => s.length > 1) })] : [])
    show(
        'taps',
        strokes.flatMap((s, i) =>
            s.length === 1
                ? [
                      {
                          type: 'Feature',
                          properties: { number: `${i + 1}` },
                          geometry: { type: 'Point', coordinates: s[0] },
                      },
                  ]
                : [],
        ),
    )
}

export interface DrawingCallbacks {
    mode: 'draw' | 'pick'
    strokes: Stroke[]
    route: Point3[] | null
    stops?: Stop[]
    onStroke: (stroke: Stroke) => void
    onTap: (point: Point2) => void
    onReopen?: (stroke: Stroke) => void
    onRemovePoint: (index: number) => void
    onMovePoint: (index: number, to: Point2) => void
    onDragRoute?: (origin: Point2, to: Point2) => void
    onSelect: (index: number) => void
}

/**
 * Freehand drawing with mouse, pen or one finger. Right-click drag pans the map (no 3D rotate).
 * Tapping near the start closes an open loop. Other taps on points remove them. Dragging
 * directly on the yellow route line inserts/moves a via point (or bends a freehand route).
 * A second finger or holding Space pans the map instead.
 */
export function attachDrawing(
    m: MapLibre,
    drawing: { current: boolean },
    latest: { current: DrawingCallbacks },
    textures?: { current: { preview: (value: number | null) => void; select: (value: number) => void } | null },
): () => void {
    const element = m.getCanvasContainer()
    const pointers = new Set<number>()
    let stroke: Stroke = []
    let snapFrom = -1
    let origin: { x: number; y: number; strokes: Stroke[]; pattern: number | null } | null = null
    let far = false
    /** index of the stroke whose point or pin is under the pointer */
    let grabbed = -1
    /** coordinate on the yellow route line when starting a route-line drag */
    let grabbedRoute: { origin: Point2; insertAt: number } | null = null
    /** right-mouse drag pan state */
    let rightPan: { id: number; x: number; y: number } | null = null
    let hoverVisible = false

    const setRouteHover = (pt: Point2 | null, snapped = false) => {
        if (!pt && !hoverVisible) return
        hoverVisible = !!pt
        const src = m.getSource('route-hover') as GeoJSONSource | undefined
        src?.setData(
            collection(
                pt ? [{ type: 'Feature', properties: { snapped }, geometry: { type: 'Point', coordinates: pt } }] : [],
            ),
        )
    }

    const snapToRoute = (pt: Point2, route: Point3[]): Point2 => {
        let best = route[0]
        let bestD = Infinity
        for (let i = 0; i < route.length; i++) {
            const d = metres(route[i], pt)
            if (d < bestD) {
                bestD = d
                best = route[i]
            }
        }
        return [best[0], best[1]]
    }

    const toPoint = (e: PointerEvent): Point2 => {
        const box = element.getBoundingClientRect()
        const { lng, lat } = m.unproject([e.clientX - box.left, e.clientY - box.top])
        return [lng, lat]
    }
    // Hit the visible road pin or the original sketch, but always store the exact sketch start.
    const loopTarget = (e: PointerEvent, pt: Point2, tap = false): Point2 | null => {
        const { strokes, route } = latest.current
        const start = strokes[0]?.[0] ?? stroke[0]
        const radius = e.pointerType === 'touch' ? LOOP_PIXELS.touch : LOOP_PIXELS.mouse
        const distance = (a: Point2, b: Point2) => m.project(a).dist(m.project(b))
        const near = (p: Point2) => distance(p, pt) <= radius && metres(p, pt) <= 800
        const pin = route?.[0]
        if (!near(start) && !(pin && near([pin[0], pin[1]]))) return null
        if (tap) return start
        // A short mark must not collapse into its own start. Ignore the point being moved.
        const away = (p: Point2) => distance(start, p) > 2 * GRAB_PIXELS[e.pointerType === 'touch' ? 'touch' : 'mouse']
        const moving = strokes[grabbed]?.length === 1
        if (strokes.some((s, i) => (!moving || i !== grabbed) && s.some(away))) return start
        if (moving || !stroke.some(away)) return null
        return start
    }
    const tapTarget = (e: PointerEvent, pt: Point2, hit: number) => {
        const { strokes, mode } = latest.current
        if (!drawing.current || mode !== 'draw' || hit > 0) return null
        // Keep ordinary point removal while the user is still setting up a route.
        if (strokes.length < 3 && !isFreehand(strokes)) return null
        const first = strokes[0]?.[0]
        const last = strokes.at(-1)?.at(-1)
        if (!first || !last || (first[0] === last[0] && first[1] === last[1])) return null
        return hit === 0 && !isFreehand(strokes) ? first : loopTarget(e, pt, true)
    }
    const previewEnd = (e: PointerEvent, pt: Point2) => {
        const target = loopTarget(e, pt)
        const pin = latest.current.route?.[0]
        setRouteHover(target && pin ? [pin[0], pin[1]] : target, !!target)
        return target ?? pt
    }
    const pointAt = (e: PointerEvent): number => {
        if (!drawing.current) return -1
        const box = element.getBoundingClientRect()
        const reach = e.pointerType === 'touch' ? GRAB_PIXELS.touch : GRAB_PIXELS.mouse
        const away = (p: ArrayLike<number>) => {
            const at = m.project([p[0], p[1]])
            return Math.hypot(at.x - (e.clientX - box.left), at.y - (e.clientY - box.top))
        }
        const { strokes, route } = latest.current
        // a line counts when all of it is under the pointer: it looks like a point then
        const distances = strokes.map(s => s.reduce((most, p) => Math.max(most, away(p)), 0))
        if (route?.length && strokes.length) {
            // the pins sit on the road, not where the user tapped
            const end = strokes.length - 1
            distances[0] = Math.min(distances[0], away(route[0]))
            distances[end] = Math.min(distances[end], away(route[route.length - 1]))
        }
        const nearest = Math.min(...distances)
        // the last one wins, so tapping the end of a loop opens it again
        return nearest <= reach ? distances.lastIndexOf(nearest) : -1
    }
    const patternAt = (e: PointerEvent): number | null => {
        if (!textures?.current || !m.getLayer('texture-hit')) return null
        const box = element.getBoundingClientRect()
        const feature = m.queryRenderedFeatures([e.clientX - box.left, e.clientY - box.top], {
            layers: ['texture-hit'],
        })[0]
        return feature?.properties.pattern ?? null
    }
    const hitRouteLine = (e: PointerEvent): boolean => {
        if (!drawing.current) return false
        const { route, strokes, onDragRoute } = latest.current
        if (!onDragRoute || !route || route.length < 2 || !strokes.length) return false
        if (!m.getLayer('route')) return false
        const box = element.getBoundingClientRect()
        const x = e.clientX - box.left
        const y = e.clientY - box.top
        const r = e.pointerType === 'touch' ? ROUTE_GRAB_PIXELS.touch : ROUTE_GRAB_PIXELS.mouse
        const hits = m.queryRenderedFeatures(
            [
                [x - r, y - r],
                [x + r, y + r],
            ],
            { layers: ['route'] },
        )
        return hits.length > 0
    }
    const cancel = () => {
        if (far) showStrokes(m, latest.current.strokes)
        setRouteHover(null)
        grabbed = -1
        grabbedRoute = null
        stroke = []
        origin = null
        far = false
    }

    const down = (e: PointerEvent) => {
        // buttons of a searched place sit in the same container
        if (e.target !== m.getCanvas()) return
        textures?.current?.preview(null)
        setRouteHover(null)
        if (e.button === 2) {
            e.preventDefault()
            cancel()
            rightPan = { id: e.pointerId, x: e.clientX, y: e.clientY }
            m.getCanvas().style.cursor = 'grabbing'
            return
        }
        pointers.add(e.pointerId)
        if (pointers.size > 1) {
            cancel()
            // enabled before MapLibre sees the touch, so two fingers pan and zoom right away
            m.dragPan.enable()
            return
        }
        if (e.button !== 0) return
        origin = { x: e.clientX, y: e.clientY, strokes: latest.current.strokes, pattern: patternAt(e) }
        far = false
        const pt = toPoint(e)
        stroke = [pt]
        snapFrom = -1
        grabbed = pointAt(e)
        grabbedRoute = null
        if (grabbed < 0 && hitRouteLine(e)) {
            const { route, stops, strokes } = latest.current
            const insertAt = route && !isFreehand(strokes) ? routeInsertIndex(route, stops, strokes, pt) : -1
            grabbedRoute = { origin: pt, insertAt }
        }
    }
    const move = (e: PointerEvent) => {
        if (rightPan && e.pointerId === rightPan.id) {
            const dx = e.clientX - rightPan.x
            const dy = e.clientY - rightPan.y
            rightPan.x = e.clientX
            rightPan.y = e.clientY
            if (dx || dy) m.panBy([-dx, -dy], { duration: 0 })
            return
        }
        if (!origin && e.pointerType === 'mouse' && e.target === m.getCanvas()) {
            const hit = pointAt(e)
            const target = tapTarget(e, toPoint(e), hit)
            const pattern = hit < 0 && !target ? patternAt(e) : null
            textures?.current?.preview(pattern)
            if (target) {
                const pin = latest.current.route?.[0]
                setRouteHover(pin ? [pin[0], pin[1]] : target, true)
                m.getCanvas().style.cursor = 'pointer'
            } else if (hit >= 0) {
                setRouteHover(null)
                m.getCanvas().style.cursor = 'grab'
            } else if (pattern !== null) {
                setRouteHover(null)
                m.getCanvas().style.cursor = 'pointer'
            } else if (hitRouteLine(e) && latest.current.route?.length) {
                setRouteHover(snapToRoute(toPoint(e), latest.current.route))
                m.getCanvas().style.cursor = 'grab'
            } else {
                setRouteHover(null)
                m.getCanvas().style.cursor = ''
            }
        }
        if (!origin || pointers.size !== 1) return
        if (origin.strokes !== latest.current.strokes) return cancel()
        far ||=
            Math.hypot(e.clientX - origin.x, e.clientY - origin.y) >
            TAP_PIXELS[e.pointerType === 'touch' ? 'touch' : 'mouse']
        if (!far || !drawing.current) return
        const { strokes } = latest.current
        // dragging from the end of a line draws on
        if (strokes[grabbed]?.length === 1) {
            const pt = toPoint(e)
            const end = grabbed === strokes.length - 1 && grabbed > 0 ? previewEnd(e, pt) : pt
            showStrokes(
                m,
                strokes.map((s, i) => (i === grabbed ? [end] : s)),
            )
            return
        }
        if (grabbedRoute) {
            const pt = toPoint(e)
            if (grabbedRoute.insertAt >= 0) {
                const preview = [...strokes]
                preview.splice(grabbedRoute.insertAt, 0, [pt])
                showStrokes(m, preview)
            } else {
                showStrokes(m, bendFreehandStrokes(strokes, grabbedRoute.origin, pt))
            }
            return
        }
        const pt = toPoint(e)
        const end = previewEnd(e, pt)
        // Keep raw samples when passing through the start, trim only the final jitter on release.
        if (end === pt) snapFrom = -1
        else if (snapFrom < 0) snapFrom = stroke.length
        stroke.push(pt)
        showStrokes(m, [...strokes, snapFrom < 0 ? stroke : [...stroke.slice(0, snapFrom), end]])
    }
    const up = (e: PointerEvent) => {
        if (rightPan && e.pointerId === rightPan.id) {
            rightPan = null
            m.getCanvas().style.cursor = ''
            return
        }
        const multi = pointers.size > 1
        pointers.delete(e.pointerId)
        if (pointers.size === 0 && drawing.current) m.dragPan.disable()
        if (multi || !origin) return
        if (origin.strokes !== latest.current.strokes) return cancel()
        const initialPattern = origin.pattern
        const done = stroke
        const dragged = far
        const point = far && latest.current.strokes[grabbed]?.length !== 1 ? -1 : grabbed
        const routeDrag = dragged ? grabbedRoute : null
        const { mode, onStroke, onTap, onSelect, onRemovePoint, onMovePoint, onDragRoute } = latest.current
        if (e.type === 'pointercancel') return cancel()
        const close = !dragged && tapTarget(e, done[0], point)
        const movingEnd = point > 0 && point === latest.current.strokes.length - 1
        const end =
            dragged && drawing.current && !routeDrag && (point < 0 || movingEnd) ? loopTarget(e, toPoint(e)) : null
        setRouteHover(null)
        grabbed = -1
        grabbedRoute = null
        origin = null
        stroke = []
        far = false
        if (close) onStroke([close])
        else if (point >= 0 && drawing.current) {
            if (dragged) onMovePoint(point, end ?? toPoint(e))
            else {
                const { strokes, onReopen } = latest.current
                const line = strokes[point]
                const last = line?.at(-1)
                if (!last) return
                if (strokes.length === 1 && line.length > 2 && last[0] === line[0][0] && last[1] === line[0][1]) {
                    onReopen?.(line.slice(0, -1))
                } else onRemovePoint(point)
            }
        } else if (routeDrag && drawing.current && onDragRoute) {
            onDragRoute(routeDrag.origin, toPoint(e))
        } else if (!dragged) {
            const box = element.getBoundingClientRect()
            const [x, y] = [e.clientX - box.left, e.clientY - box.top]
            const hit = m.getLayer('alternatives')
                ? m.queryRenderedFeatures(
                      [
                          [x - 8, y - 8],
                          [x + 8, y + 8],
                      ],
                      { layers: ['alternatives'] },
                  )[0]
                : undefined
            const pattern = initialPattern ?? patternAt(e)
            if (pattern !== null) textures?.current?.select(pattern)
            else if (mode === 'pick' && hit) onSelect(Number(hit.properties.index))
            else if (mode === 'pick') onTap(done[0])
            else if (drawing.current) onStroke(done)
        } else if (drawing.current && done.length > 1) {
            if (end) {
                if (snapFrom >= 0) done.length = snapFrom
                done.push(end)
            } else if (snapFrom >= 0) done.push(toPoint(e))
            onStroke(done)
        }
    }

    // typing a space or pressing a focused button must keep working
    const typing = (e: KeyboardEvent) =>
        (e.target as HTMLElement).closest?.('input, textarea, select, button, a, [role=slider]')
    let spacePanning = false
    const endSpacePan = () => {
        if (!spacePanning) return
        spacePanning = false
        drawing.current = true
        m.dragPan.disable()
    }
    const keyDown = (e: KeyboardEvent) => {
        if (e.code !== 'Space' || spacePanning || typing(e) || !drawing.current) return
        e.preventDefault()
        cancel()
        spacePanning = true
        drawing.current = false
        m.dragPan.enable()
    }
    const keyUp = (e: KeyboardEvent) => {
        if (e.code === 'Space') endSpacePan()
    }

    const preventMenu = (e: MouseEvent) => e.preventDefault()
    const clearHover = () => {
        setRouteHover(null)
        textures?.current?.preview(null)
    }

    element.addEventListener('pointerdown', down, true)
    element.addEventListener('pointerleave', clearHover)
    element.addEventListener('contextmenu', preventMenu)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('keydown', keyDown)
    window.addEventListener('keyup', keyUp)
    window.addEventListener('blur', endSpacePan)
    return () => {
        endSpacePan()
        setRouteHover(null)
        element.removeEventListener('pointerdown', down, true)
        element.removeEventListener('pointerleave', clearHover)
        element.removeEventListener('contextmenu', preventMenu)
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', up)
        window.removeEventListener('keydown', keyDown)
        window.removeEventListener('keyup', keyUp)
        window.removeEventListener('blur', endSpacePan)
    }
}
