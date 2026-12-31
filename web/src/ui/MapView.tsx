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
import type { Feature } from 'geojson'
import { Hand, Mountain, Pencil, Layers } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ClimbApproach } from '../lib/approaches'
import type { RouteWarning } from '../lib/closures'
import { compass, dec, hm, km } from '../lib/format'
import type { Point2, Point3, Stop } from '../lib/routing'
import type { Stroke } from '../lib/sketch'
import { loadViewport, saveViewport } from '../lib/store'
import { attachDrawing, collection, lineOf, showStrokes } from './map/drawing'

import type { Section } from '../lib/sections'
import { addTextureLayers, highlight, textures, type Mode } from './map/textures'
import { TextureKey } from './map/TextureKey'

setWorkerUrl(workerUrl)

function paintTypes(map: MapLibre | null, display: ReturnType<typeof textures> | null) {
    const source = map?.getSource('textures') as GeoJSONSource | undefined
    source?.setData(collection(display?.features ?? []))
}

export interface MapClimb {
    coords: Point2[]
    summit: Point2
    number: number
    active: boolean
}

interface Props {
    owner: string
    dark: boolean
    /** drawing adds strokes; picking only reports taps */
    mode: 'draw' | 'pick'
    strokes: Stroke[]
    route: Point3[] | null
    stops?: Stop[]
    sections?: Section[]
    distance: number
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
    onReopen?: (stroke: Stroke) => void
    onRemovePoint: (index: number) => void
    onMovePoint: (index: number, to: Point2) => void
    onDragRoute?: (origin: Point2, to: Point2) => void
    onSelect: (index: number) => void
    onCentre: (point: Point2) => void
    /** more tools next to the map's own */
    children?: ReactNode
}

const GRAZ: Point2 = [15.4395, 47.0707]
const STYLES = {
    light: 'https://tiles.openfreemap.org/styles/liberty',
    dark: 'https://tiles.openfreemap.org/styles/fiord',
}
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
    const [showTypes, setShowTypes] = useState(false)
    const [mode, setMode] = useState<Mode>('ground')
    const display = useMemo(
        () => (showTypes && props.route && props.sections?.length ? textures(props.route, props.sections, mode) : null),
        [showTypes, props.route, props.sections, mode],
    )
    const [pinned, setPinned] = useState<number | null>(null)
    const [preview, setPreview] = useState<number | null>(null)
    const active = preview ?? pinned
    const select = (value: number) => {
        setPreview(null)
        setPinned(previous => (previous === value ? null : value))
    }
    const actions = display ? { preview: setPreview, select } : null
    const textureActions = useRef(actions)
    textureActions.current = actions
    const currentHighlight = useRef(active)
    currentHighlight.current = active
    const currentDisplay = useRef(display)
    currentDisplay.current = display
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

    useEffect(() => {
        setPinned(null)
        setPreview(null)
        paintTypes(map.current, display)
    }, [display])
    useEffect(() => {
        highlight(map.current, active)
    }, [active])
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
            warnings.flatMap(w =>
                w.coords && w.coords.length >= 2 ? [lineOf(w.coords, { severity: w.severity })] : [],
            ),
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
        const owner = props.owner
        const saved = loadViewport(owner)
        try {
            m = new MapLibre({
                container: container.current!,
                trackResize: false, // the observer below does it
                style: STYLES[latest.current.dark ? 'dark' : 'light'],
                center: saved?.center ?? GRAZ,
                zoom: saved?.zoom ?? 11.5,
                maxPitch: 75,
                touchPitch: false,
                attributionControl: { compact: true },
            })
        } catch {
            setFailed('Die Karte braucht WebGL. Aktiviere die Hardwarebeschleunigung im Browser.')
            return
        }
        map.current = m
        // Keep two-finger pan and pinch zoom. The 3D button controls terrain pitch.
        m.dragRotate.disable()
        m.touchZoomRotate.disableRotation()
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
            for (const id of [
                'alternatives',
                'approaches',
                'sketch',
                'taps',
                'route',
                'route-climbs',
                'route-hover',
                'route-climb-badges',
                'closures',
                'closure-points',
            ])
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
            m.addLayer(
                { id: 'hillshade', type: 'hillshade', source: 'dem', layout: { visibility: 'none' } },
                firstLabel,
            )
            m.addLayer({
                id: 'sketch',
                type: 'line',
                source: 'sketch',
                filter: ['==', ['get', 'freehand'], true],
                layout: round,
                paint: { 'line-color': '#ff5a36', 'line-width': 9, 'line-opacity': 0.45 },
            })
            m.addLayer({
                id: 'alternatives-case',
                type: 'line',
                source: 'alternatives',
                layout: round,
                paint: { 'line-color': '#fff', 'line-width': 6 },
            })
            m.addLayer({
                id: 'alternatives',
                type: 'line',
                source: 'alternatives',
                layout: round,
                paint: { 'line-color': '#4d8790', 'line-width': 3.5 },
            })
            m.addLayer({
                id: 'approaches-case',
                type: 'line',
                source: 'approaches',
                layout: round,
                paint: { 'line-color': '#0d3b45', 'line-width': 9 },
            })
            m.addLayer({
                id: 'approaches',
                type: 'line',
                source: 'approaches',
                layout: round,
                paint: { 'line-color': '#ff6b3d', 'line-width': 5 },
            })
            m.addLayer({
                id: 'route-case',
                type: 'line',
                source: 'route',
                layout: round,
                paint: { 'line-color': '#0d3b45', 'line-width': 9 },
            })
            m.addLayer({
                id: 'route',
                type: 'line',
                source: 'route',
                layout: round,
                paint: { 'line-color': '#ffd84d', 'line-width': 5 },
            })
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
            addTextureLayers(m)
            m.addLayer({
                id: 'route-hover',
                type: 'circle',
                source: 'route-hover',
                paint: {
                    'circle-radius': ['case', ['==', ['get', 'snapped'], true], 16, 7],
                    'circle-color': '#fff',
                    'circle-stroke-color': ['case', ['==', ['get', 'snapped'], true], '#00a396', '#0d3b45'],
                    'circle-stroke-width': 3,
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
            m.addLayer({
                id: 'taps',
                type: 'circle',
                source: 'taps',
                paint: {
                    'circle-radius': 10,
                    'circle-color': '#c43c1c',
                    'circle-stroke-color': '#fff',
                    'circle-stroke-width': 2.5,
                },
            })
            m.addLayer({
                id: 'tap-numbers',
                type: 'symbol',
                source: 'taps',
                layout: {
                    'text-field': ['get', 'number'],
                    'text-font': ['Noto Sans Bold'],
                    'text-size': 13,
                    'text-allow-overlap': true,
                },
                paint: { 'text-color': '#fff' },
            })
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
            paintTypes(m, currentDisplay.current)
            highlight(m, currentHighlight.current)
        })
        m.on('moveend', () => {
            const c = m.getCenter()
            const center: Point2 = [c.lng, c.lat]
            saveViewport({ center, zoom: m.getZoom() }, owner)
            latest.current.onCentre(center)
        })
        const observer = new ResizeObserver(([entry]) => {
            // hidden behind another page
            if (!entry.contentRect.height) return
            if (fitPending.current) return fitRoute()
            const grown = entry.contentRect.height - m.getCanvas().clientHeight
            m.resize()
            // resizing keeps the centre; keep the top instead, so points stay under the finger when the profile opens
            if (grown && !m.isMoving()) m.panBy([0, grown / 2], { duration: 0 })
        })
        observer.observe(container.current!)
        const stopDrawing = attachDrawing(m, drawingRef, latest, textureActions)
        return () => {
            stopDrawing()
            observer.disconnect()
            m.remove()
            map.current = null
        }
    }, [props.owner])

    const fitPending = useRef(false)
    const fitRoute = () => {
        const m = map.current
        const route = latest.current.route
        // without a size there is nothing to fit into, the observer comes back to it
        fitPending.current = !!m && !m.getContainer().clientHeight
        if (!m || fitPending.current || !route?.length) return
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
    }

    const firstStyle = useRef(true)
    useEffect(() => {
        if (firstStyle.current) firstStyle.current = false
        else map.current?.setStyle(STYLES[props.dark ? 'dark' : 'light'], { diff: false })
    }, [props.dark])

    useEffect(sync, [
        props.strokes,
        props.route,
        props.climbs,
        props.warnings,
        props.approaches,
        props.alternatives,
        props.selected,
    ])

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
        if (props.fit) fitRoute()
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
                            <button
                                aria-pressed={moving}
                                onClick={() => setMoving(true)}
                                title="Karte verschieben (oder Rechtsklick / Leertaste halten)"
                            >
                                <Hand size={20} />
                                <span>Bewegen</span>
                            </button>
                        </>
                    )}
                    <button aria-pressed={relief} onClick={() => setRelief(!relief)} title="Gelände in 3D">
                        <Mountain size={20} />
                        <span>3D</span>
                    </button>
                    <button
                        className="texture-toggle"
                        type="button"
                        disabled={!props.sections?.length}
                        aria-label="Belag und Wegtyp"
                        title={
                            props.sections?.length
                                ? 'Belag und Wegtyp einblenden oder ausblenden'
                                : 'Keine Abschnittsdaten – Strecke neu berechnen'
                        }
                        aria-pressed={!!display}
                        onClick={() => setShowTypes(!showTypes)}
                    >
                        <Layers size={20} />
                        <span>Belag</span>
                    </button>
                </div>
                {props.children}
            </div>
            {display && (
                <TextureKey
                    active={active}
                    pinned={pinned}
                    preview={setPreview}
                    select={select}
                    mode={mode}
                    change={setMode}
                    legend={display.legend}
                    distance={props.distance}
                />
            )}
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
