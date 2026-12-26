import {
    GeolocateControl,
    LngLatBounds,
    Map as MapLibre,
    Marker,
    NavigationControl,
    ScaleControl,
    setWorkerUrl,
    type GeoJSONSource,
} from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import type { Feature, FeatureCollection } from 'geojson'
import { Hand, Mountain, Pencil } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ClimbApproach } from '../lib/approaches'
import type { RouteWarning } from '../lib/closures'
import { compass, dec, hm, km } from '../lib/format'
import type { Point2, Point3 } from '../lib/routing'
import type { Stroke } from '../lib/sketch'
import { loadViewport, saveViewport } from '../lib/store'

setWorkerUrl(workerUrl)

export interface MapClimb {
    coords: Point2[]
    summit: Point2
    number: number
    active: boolean
}

interface Props {
    dark: boolean
    /** drawing adds strokes; picking only reports taps */
    mode: 'draw' | 'pick'
    strokes: Stroke[]
    route: Point3[] | null
    climbs?: MapClimb[]
    warnings?: RouteWarning[]
    alternatives: Point3[][]
    selected: number | null
    start: Point2 | null
    /** rider position while hovering the profile */
    rider: [number, number] | null
    fit: number
    focus?: { point: Point2; name: string; isPass?: boolean; seq: number } | null
    approaches?: ClimbApproach[]
    approachesLoading?: boolean
    onLoadApproaches?: () => void
    onUseApproach?: (approach: ClimbApproach) => void
    onClearFocus?: () => void
    onAddFocusPoint?: (point: Point2) => void
    onStroke: (stroke: Stroke) => void
    onTap: (point: Point2) => void
    onRemovePoint: (index: number) => void
    onMovePoint: (index: number, to: Point2) => void
    onSelect: (index: number) => void
    onCentre: (point: Point2) => void
    /** more tools next to the map's own */
    children?: ReactNode
}

const GRAZ: Point2 = [15.4395, 47.0707]
const STYLES = { light: 'https://tiles.openfreemap.org/styles/liberty', dark: 'https://tiles.openfreemap.org/styles/fiord' }
/** Fiord in the app's teal, with roads lighter than the land and labels that stay readable. */
const DARK_MAP: [layers: RegExp, property: 'background-color' | 'fill-color' | 'line-color', colour: string][] = [
    [/^background$/, 'background-color', '#2f4f5b'],
    [/^road_area_pier$/, 'fill-color', '#2f4f5b'],
    [/^road_pier$/, 'line-color', '#2f4f5b'],
    [/^water$/, 'fill-color', '#1f5468'],
    [/^waterway$/, 'line-color', '#3b7f96'],
    [/^landcover_wood$/, 'fill-color', '#2f5a52'],
    [/^park$/, 'fill-color', '#356257'],
    [/^highway_(path|minor)$/, 'line-color', '#577682'],
    [/^highway_major_(inner|subtle)$/, 'line-color', '#7c98a3'],
    [/^highway_motorway_(inner|subtle)$/, 'line-color', '#93a9b2'],
    [/^highway_(major|motorway)_casing$/, 'line-color', '#264049'],
]

const TERRAIN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
/** a finger shakes more than a mouse */
const TAP_PIXELS = { mouse: 6, touch: 14 }
/** how close to a point counts as touching it */
const GRAB_PIXELS = { mouse: 12, touch: 22 }

const collection = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features })
const lineOf = (coordinates: number[][], properties = {}): Feature => ({
    type: 'Feature',
    properties,
    geometry: { type: 'LineString', coordinates },
})

function showStrokes(m: MapLibre | null, strokes: Stroke[]) {
    const show = (id: string, features: Feature[]) =>
        (m?.getSource(id) as GeoJSONSource | undefined)?.setData(collection(features))
    const line = strokes.flat()
    show('sketch', line.length > 1 ? [lineOf(line, { freehand: strokes.some(s => s.length > 1) })] : [])
    show(
        'taps',
        strokes.flatMap((s, i) =>
            s.length === 1
                ? [{ type: 'Feature', properties: { number: `${i + 1}` }, geometry: { type: 'Point', coordinates: s[0] } }]
                : [],
        ),
    )
}

function marker(className: string): Marker {
    const element = document.createElement('div')
    element.className = className
    return new Marker({ element })
}

export default function MapView(props: Props) {
    const container = useRef<HTMLDivElement>(null)
    const map = useRef<MapLibre>(null)
    const latest = useRef(props)
    latest.current = props
    const [moving, setMoving] = useState(false)
    const [relief, setRelief] = useState(false)
    const reliefRef = useRef(relief)
    reliefRef.current = relief
    const [failed, setFailed] = useState('')
    const drawing = props.mode === 'draw' && !moving
    const drawingRef = useRef(drawing)
    drawingRef.current = drawing

    const set = (id: string, features: Feature[]) =>
        (map.current?.getSource(id) as GeoJSONSource | undefined)?.setData(collection(features))

    const sync = () => {
        const { strokes, route, climbs = [], warnings = [], approaches = [], alternatives, selected } = latest.current
        showStrokes(map.current, strokes)
        set('route', route ? [lineOf(route)] : [])
        set(
            'route-climbs',
            climbs.map(c => lineOf(c.coords, { active: c.active })),
        )
        set(
            'route-climb-badges',
            climbs.map(c => ({
                type: 'Feature',
                properties: { number: String(c.number), active: c.active },
                geometry: { type: 'Point', coordinates: c.summit },
            })),
        )
        set(
            'closures',
            warnings.flatMap(w => (w.coords && w.coords.length >= 2 ? [lineOf(w.coords, { severity: w.severity })] : [])),
        )
        set(
            'closure-points',
            warnings.map(w => ({
                type: 'Feature',
                properties: { severity: w.severity },
                geometry: { type: 'Point', coordinates: w.point },
            })),
        )
        set(
            'approaches',
            approaches.map((a, index) => lineOf(a.coords, { index })),
        )
        set(
            'alternatives',
            alternatives.flatMap((c, index) => (index === selected ? [] : [lineOf(c, { index })])),
        )
    }

    const applyRelief = () => {
        const m = map.current
        if (!m?.getSource('dem')) return
        m.setTerrain(reliefRef.current ? { source: 'dem', exaggeration: 1.3 } : null)
        m.setLayoutProperty('hillshade', 'visibility', reliefRef.current ? 'visible' : 'none')
    }

    useEffect(() => {
        let m: MapLibre
        const saved = loadViewport()
        try {
            m = new MapLibre({
                container: container.current!,
                trackResize: false, // the observer below does it
                style: STYLES[latest.current.dark ? 'dark' : 'light'],
                center: saved?.center ?? GRAZ,
                zoom: saved?.zoom ?? 11.5,
                maxPitch: 75,
                attributionControl: { compact: true },
            })
        } catch {
            setFailed('Die Karte braucht WebGL. Aktiviere die Hardwarebeschleunigung im Browser.')
            return
        }
        map.current = m
        // Right-click drags pan the map instead of tilting/rotating into 3D (use the 3D button for terrain pitch)
        m.dragRotate.disable()
        m.addControl(new NavigationControl({ visualizePitch: true }), 'top-right')
        m.addControl(new GeolocateControl({ positionOptions: { enableHighAccuracy: true } }), 'top-right')
        m.addControl(new ScaleControl(), 'bottom-right')

        // runs again after a theme change, because a new style drops all own layers
        m.on('style.load', () => {
            m.addSource('dem', {
                type: 'raster-dem',
                tiles: [TERRAIN],
                encoding: 'terrarium',
                tileSize: 256,
                maxzoom: 13,
                attribution: 'Relief: <a href="https://github.com/tilezen/joerd">Tilezen Joerd</a>',
            })
            for (const id of ['alternatives', 'approaches', 'sketch', 'taps', 'route', 'route-climbs', 'route-climb-badges', 'closures', 'closure-points'])
                m.addSource(id, { type: 'geojson', data: collection([]) })
            for (const { id, type } of latest.current.dark ? m.getStyle().layers : []) {
                for (const [layers, property, colour] of DARK_MAP)
                    if (layers.test(id)) m.setPaintProperty(id, property, colour)
                if (type !== 'symbol') continue
                m.setPaintProperty(id, 'text-color', '#e3edef')
                m.setPaintProperty(id, 'text-halo-color', '#1b3842')
            }
            const firstLabel = m.getStyle().layers.find(l => l.type === 'symbol')?.id
            const round = { 'line-cap': 'round', 'line-join': 'round' } as const
            m.addLayer({ id: 'hillshade', type: 'hillshade', source: 'dem', layout: { visibility: 'none' } }, firstLabel)
            m.addLayer({ id: 'sketch', type: 'line', source: 'sketch', filter: ['==', ['get', 'freehand'], true], layout: round, paint: { 'line-color': '#ff5a36', 'line-width': 9, 'line-opacity': 0.45 } })
            m.addLayer({ id: 'alternatives-case', type: 'line', source: 'alternatives', layout: round, paint: { 'line-color': '#fff', 'line-width': 6 } })
            m.addLayer({ id: 'alternatives', type: 'line', source: 'alternatives', layout: round, paint: { 'line-color': '#4d8790', 'line-width': 3.5 } })
            m.addLayer({ id: 'approaches-case', type: 'line', source: 'approaches', layout: round, paint: { 'line-color': '#0d3b45', 'line-width': 9 } })
            m.addLayer({ id: 'approaches', type: 'line', source: 'approaches', layout: round, paint: { 'line-color': '#ff6b3d', 'line-width': 5 } })
            m.addLayer({ id: 'route-case', type: 'line', source: 'route', layout: round, paint: { 'line-color': '#0d3b45', 'line-width': 9 } })
            m.addLayer({ id: 'route', type: 'line', source: 'route', layout: round, paint: { 'line-color': '#ffd84d', 'line-width': 5 } })
            m.addLayer({
                id: 'route-climbs',
                type: 'line',
                source: 'route-climbs',
                layout: round,
                paint: {
                    'line-color': '#ff6b3d',
                    'line-width': ['case', ['==', ['get', 'active'], true], 8, 5.5],
                },
            })
            m.addLayer({
                id: 'route-climb-badges',
                type: 'circle',
                source: 'route-climb-badges',
                paint: {
                    'circle-radius': ['case', ['==', ['get', 'active'], true], 12, 10],
                    'circle-color': '#0d3b45',
                    'circle-stroke-color': ['case', ['==', ['get', 'active'], true], '#ffd84d', '#fff'],
                    'circle-stroke-width': 2.5,
                },
            })
            m.addLayer({
                id: 'route-climb-numbers',
                type: 'symbol',
                source: 'route-climb-badges',
                layout: {
                    'text-field': ['get', 'number'],
                    'text-font': ['Noto Sans Bold'],
                    'text-size': 12,
                    'text-allow-overlap': true,
                },
                paint: { 'text-color': '#fff' },
            })
            m.addLayer({ id: 'taps', type: 'circle', source: 'taps', paint: { 'circle-radius': 10, 'circle-color': '#c43c1c', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } })
            m.addLayer({ id: 'tap-numbers', type: 'symbol', source: 'taps', layout: { 'text-field': ['get', 'number'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-allow-overlap': true }, paint: { 'text-color': '#fff' } })
            m.addLayer({
                id: 'closures',
                type: 'line',
                source: 'closures',
                layout: round,
                paint: {
                    'line-color': ['case', ['==', ['get', 'severity'], 'danger'], '#e11d48', '#f59e0b'],
                    'line-width': 7,
                    'line-dasharray': [1.5, 1.2],
                },
            })
            m.addLayer({
                id: 'closure-points',
                type: 'circle',
                source: 'closure-points',
                paint: {
                    'circle-radius': 9,
                    'circle-color': ['case', ['==', ['get', 'severity'], 'danger'], '#e11d48', '#f59e0b'],
                    'circle-stroke-color': '#fff',
                    'circle-stroke-width': 2.5,
                },
            })
            applyRelief()
            sync()
        })
        m.on('moveend', () => {
            const c = m.getCenter()
            const center: Point2 = [c.lng, c.lat]
            saveViewport({ center, zoom: m.getZoom() })
            latest.current.onCentre(center)
        })
        const observer = new ResizeObserver(([entry]) => {
            const grown = entry.contentRect.height - m.getCanvas().clientHeight
            m.resize()
            // resizing keeps the centre; keep the top instead, so points stay under the finger when the profile opens
            if (grown && !m.isMoving()) m.panBy([0, grown / 2], { duration: 0 })
        })
        observer.observe(container.current!)
        const stopDrawing = attachDrawing(m, drawingRef, latest)
        return () => {
            stopDrawing()
            observer.disconnect()
            m.remove()
            map.current = null
        }
    }, [])

    const firstStyle = useRef(true)
    useEffect(() => {
        if (firstStyle.current) firstStyle.current = false
        else map.current?.setStyle(STYLES[props.dark ? 'dark' : 'light'], { diff: false })
    }, [props.dark])

    useEffect(sync, [props.strokes, props.route, props.climbs, props.warnings, props.approaches, props.alternatives, props.selected])

    useEffect(() => {
        const m = map.current
        if (!m) return
        applyRelief()
        m.easeTo({ pitch: relief ? 60 : 0, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900 })
    }, [relief])

    useEffect(() => {
        const m = map.current
        if (!m) return
        if (drawing) m.dragPan.disable()
        else m.dragPan.enable()
    }, [drawing])

    useEffect(() => {
        const m = map.current
        const route = latest.current.route
        if (!m || !props.fit || !route?.length) return
        const bounds = route.reduce((b, c) => b.extend([c[0], c[1]]), new LngLatBounds())
        // the result just opened below and made the map smaller
        m.resize()
        // on phones the tools take two rows
        const top = m.getContainer().clientWidth < 700 ? 132 : 84
        m.fitBounds(bounds, {
            padding: { top, right: 60, left: 40, bottom: 48 },
            maxZoom: 15,
            duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900,
        })
    }, [props.fit])

    useEffect(() => {
        const m = map.current
        const focus = props.focus
        if (!m || !focus) return
        m.easeTo({
            center: focus.point,
            zoom: Math.max(m.getZoom(), 13.5),
            duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 700,
        })
    }, [props.focus])

    useEffect(() => {
        const m = map.current
        const list = props.approaches
        if (!m || !list?.length) return
        const bounds = new LngLatBounds()
        for (const a of list) for (const c of a.coords) bounds.extend(c)
        const top = m.getContainer().clientWidth < 700 ? 132 : 84
        m.fitBounds(bounds, {
            padding: { top, right: 60, left: 40, bottom: 96 },
            maxZoom: 14,
            duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 700,
        })
    }, [props.approaches])

    // highlighted search result pin with label, optional "+ waypoint" / "Auffahrten" buttons and dismiss
    const focusMarker = useRef<Marker | null>(null)
    useEffect(() => {
        focusMarker.current?.remove()
        focusMarker.current = null
        const m = map.current
        const focus = props.focus
        if (!m || !focus) return
        const el = document.createElement('div')
        el.className = 'pin-place'
        const halo = document.createElement('span')
        halo.className = 'pin-place-halo'
        const dot = document.createElement('span')
        dot.className = 'pin-place-dot'
        const pill = document.createElement('div')
        pill.className = 'pin-place-pill'
        const label = document.createElement('span')
        label.textContent = focus.name
        pill.appendChild(label)
        if (props.onLoadApproaches && !props.approaches?.length) {
            const btn = document.createElement('button')
            btn.type = 'button'
            btn.className = 'pin-place-sub'
            btn.disabled = !!props.approachesLoading
            btn.textContent = props.approachesLoading ? 'Auffahrten …' : 'Auffahrten'
            btn.title = `Anstiegs-Auffahrten zu ${focus.name} auf der Karte anzeigen`
            btn.onclick = e => {
                e.stopPropagation()
                latest.current.onLoadApproaches?.()
            }
            pill.appendChild(btn)
        }
        if (props.mode === 'draw' && props.onAddFocusPoint) {
            const add = document.createElement('button')
            add.type = 'button'
            add.className = 'pin-place-add'
            add.textContent = '+ Punkt'
            add.title = `${focus.name} als Wegpunkt hinzufügen`
            add.onclick = e => {
                e.stopPropagation()
                latest.current.onAddFocusPoint?.(focus.point)
                latest.current.onClearFocus?.()
            }
            pill.appendChild(add)
        }
        if (props.onClearFocus) {
            const close = document.createElement('button')
            close.type = 'button'
            close.className = 'pin-place-close'
            close.textContent = '×'
            close.setAttribute('aria-label', 'Markierung ausblenden')
            close.title = 'Ausblenden'
            close.onclick = e => {
                e.stopPropagation()
                latest.current.onClearFocus?.()
            }
            pill.appendChild(close)
        }
        el.append(halo, dot, pill)
        focusMarker.current = new Marker({ element: el, anchor: 'center' }).setLngLat(focus.point).addTo(m)
        return () => {
            focusMarker.current?.remove()
            focusMarker.current = null
        }
    }, [props.focus, props.mode, props.approachesLoading, props.approaches?.length])

    // start, finish, search start and rider
    const markers = useRef<Record<string, Marker>>({})
    const place = (id: string, position: ArrayLike<number> | null | undefined) => {
        const m = map.current
        if (!m) return
        if (!position) {
            markers.current[id]?.remove()
            return
        }
        markers.current[id] ??= marker(`pin pin-${id}`)
        markers.current[id].setLngLat([position[0], position[1]]).addTo(m)
    }
    useEffect(() => {
        const first = props.route?.[0] ?? props.strokes[0]?.[0]
        const last = props.route?.[props.route.length - 1]
        place('finish', last)
        place('start', first)
    }, [props.route, props.strokes])
    useEffect(() => place('search', props.start), [props.start])
    useEffect(() => place('rider', props.rider), [props.rider])

    return (
        <div className={`map ${drawing ? 'drawing' : ''}`}>
            <div ref={container} className="map-canvas" />
            {failed && <p className="map-failed">{failed}</p>}
            <div className="map-bars">
                <div className="map-tools">
                    {props.mode === 'draw' && (
                        <>
                            <button aria-pressed={!moving} onClick={() => setMoving(false)} title="Strecke zeichnen">
                                <Pencil size={20} />
                                <span>Zeichnen</span>
                            </button>
                            <button aria-pressed={moving} onClick={() => setMoving(true)} title="Karte verschieben (oder Rechtsklick / Leertaste halten)">
                                <Hand size={20} />
                                <span>Bewegen</span>
                            </button>
                        </>
                    )}
                    <button aria-pressed={relief} onClick={() => setRelief(!relief)} title="Gelände in 3D">
                        <Mountain size={20} />
                        <span>3D</span>
                    </button>
                </div>
                {props.children}
            </div>
            {!!props.approaches?.length && props.focus && (
                <div className="approaches-bar" role="region" aria-label={`Auffahrten zu ${props.focus.name}`}>
                    <span className="approaches-title">Auffahrten {props.focus.name}</span>
                    <div className="approaches-list">
                        {props.approaches.map((a, i) => (
                            <button
                                key={i}
                                type="button"
                                className="approach-chip"
                                title="Diese Auffahrt als Strecke übernehmen"
                                onClick={() => props.onUseApproach?.(a)}
                            >
                                <b>aus {compass(a.fromHeading)}</b>
                                <span>
                                    {km(a.length)} · {hm(a.gain)} · {dec(a.grade)} %
                                </span>
                            </button>
                        ))}
                    </div>
                </div>
            )}
        </div>
    )
}

/** Freehand drawing with mouse, pen or one finger. Right-click drag pans the map (no 3D rotate). Tapping a point or the end of a line removes it, dragging a point moves it. A second finger or the space bar moves the map instead. */
function attachDrawing(m: MapLibre, drawing: { current: boolean }, latest: { current: Props }): () => void {
    const element = m.getCanvasContainer()
    const pointers = new Set<number>()
    let stroke: Stroke = []
    let origin: { x: number; y: number } | null = null
    let far = false
    /** index of the stroke whose point or pin is under the pointer */
    let grabbed = -1
    /** right-mouse drag pan state */
    let rightPan: { id: number; x: number; y: number } | null = null

    const toPoint = (e: PointerEvent): Point2 => {
        const box = element.getBoundingClientRect()
        const { lng, lat } = m.unproject([e.clientX - box.left, e.clientY - box.top])
        return [lng, lat]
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
    const cancel = () => {
        if (far) showStrokes(m, latest.current.strokes)
        grabbed = -1
        stroke = []
        origin = null
        far = false
    }

    const down = (e: PointerEvent) => {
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
        origin = { x: e.clientX, y: e.clientY }
        far = false
        stroke = [toPoint(e)]
        grabbed = pointAt(e)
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
        if (!origin && e.pointerType === 'mouse' && e.target === m.getCanvas())
            m.getCanvas().style.cursor = pointAt(e) >= 0 ? 'grab' : ''
        if (!origin || pointers.size !== 1) return
        far ||= Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > TAP_PIXELS[e.pointerType === 'touch' ? 'touch' : 'mouse']
        if (!far || !drawing.current) return
        const { strokes } = latest.current
        // dragging from the end of a line draws on
        if (strokes[grabbed]?.length === 1) {
            showStrokes(m, strokes.map((s, i) => (i === grabbed ? [toPoint(e)] : s)))
            return
        }
        stroke.push(toPoint(e))
        showStrokes(m, [...strokes, stroke])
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
        const done = stroke
        const dragged = far
        const point = far && latest.current.strokes[grabbed]?.length !== 1 ? -1 : grabbed
        const { mode, onStroke, onTap, onSelect, onRemovePoint, onMovePoint } = latest.current
        if (e.type === 'pointercancel') return cancel()
        grabbed = -1
        origin = null
        stroke = []
        far = false
        if (point >= 0 && drawing.current) {
            if (dragged) onMovePoint(point, toPoint(e))
            else onRemovePoint(point)
        } else if (!dragged) {
            const box = element.getBoundingClientRect()
            const [x, y] = [e.clientX - box.left, e.clientY - box.top]
            const hit = m.getLayer('alternatives')
                ? m.queryRenderedFeatures([[x - 8, y - 8], [x + 8, y + 8]], { layers: ['alternatives'] })[0]
                : undefined
            if (mode === 'pick' && hit) onSelect(Number(hit.properties.index))
            else if (mode === 'pick') onTap(done[0])
            else if (drawing.current) onStroke(done)
        } else if (drawing.current && done.length > 1) onStroke(done)
    }

    // typing a space or pressing a focused button must keep working
    const typing = (e: KeyboardEvent) => (e.target as HTMLElement).closest?.('input, textarea, select, button, a, [role=slider]')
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

    element.addEventListener('pointerdown', down, true)
    element.addEventListener('contextmenu', preventMenu)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('keydown', keyDown)
    window.addEventListener('keyup', keyUp)
    window.addEventListener('blur', endSpacePan)
    return () => {
        endSpacePan()
        element.removeEventListener('pointerdown', down, true)
        element.removeEventListener('contextmenu', preventMenu)
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', up)
        window.removeEventListener('keydown', keyDown)
        window.removeEventListener('keyup', keyUp)
        window.removeEventListener('blur', endSpacePan)
    }
}
