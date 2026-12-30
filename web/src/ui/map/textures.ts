import type { Map as MapLibre } from 'maplibre-gl'
import { metres, type Point3, type Point2 } from '../../lib/routing'
import type { Ground, Road, Section } from '../../lib/sections'
import { lineOf } from './drawing'

export type Mode = 'ground' | 'road'
// Dash lengths are multiples of the two-pixel centre stroke, shared with the legend.
export const patterns: number[][] = [[], [6, 2], [1, 2], [3, 1, 1, 1], [2, 1], [8, 1, 1, 1, 1, 1], [1, 5]]
const types: Record<Ground | Road, [string, number]> = {
    paved: ['Befestigt', 0],
    blocks: ['Pflaster', 4],
    gravel: ['Schotter / verdichtet', 2],
    natural: ['Übrige Naturwege', 3],
    main: ['Hauptstraße', 1],
    regional: ['Verbindungsstraße', 4],
    local: ['Nebenstraße', 0],
    cycle: ['Radweg / Fahrradstraße', 5],
    track: ['Feld- / Forstweg', 2],
    path: ['Pfad / Trail', 3],
    unknown: ['Keine Angabe', 6],
}

const accents = [
    ['texture-halo', 19, '#fff'],
    ['texture-outline', 15, '#0d3b45'],
    ['texture-fill', 10, '#ffd84d'],
] as const

export function highlight(map: MapLibre | null, pattern: number | null) {
    if (!map?.getLayer('texture-hit')) return
    for (const [id] of accents) map.setFilter(id, ['==', ['get', 'pattern'], pattern ?? -1])
}

export function addTextureLayers(map: MapLibre) {
    map.addSource('textures', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, tolerance: 0 })
    // A continuous hit area also covers the gaps in dashed lines and solid routes.
    map.addLayer({
        id: 'texture-hit',
        source: 'textures',
        type: 'line',
        paint: { 'line-width': 14, 'line-opacity': 0 },
    })
    for (const [id, width, color] of accents) {
        map.addLayer({
            id,
            type: 'line',
            source: 'textures',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            filter: ['==', ['get', 'pattern'], -1],
            paint: { 'line-width': width, 'line-color': color },
        })
    }
    patterns.forEach((dash, i) => {
        if (!i) return
        map.addLayer({
            id: 'texture-' + i,
            type: 'line',
            source: 'textures',
            filter: ['==', ['get', 'pattern'], i],
            layout: { 'line-join': 'round', 'line-cap': 'butt' },
            paint: { 'line-color': '#0d3b45', 'line-width': 2, 'line-dasharray': dash },
        })
    })
}

/** Match message distances to geometry, retaining shared boundaries even inside a long edge. */
export function textures(coords: Point3[], sections: Section[], mode: Mode) {
    const column = mode === 'ground' ? 1 : 2
    const shares = new Map<Ground | Road, number>()
    const features = []
    const lengths = [0]
    for (let i = 1; i < coords.length; i++) lengths.push(lengths[i - 1] + metres(coords[i - 1], coords[i]))
    const total = lengths.at(-1) ?? 0
    let edge = 1
    let previous = 0
    let start: Point2 = [coords[0][0], coords[0][1]]
    for (let i = 0; i < sections.length; i++) {
        const kind = sections[i][column]
        const end = sections[i][0]
        shares.set(kind, (shares.get(kind) ?? 0) + (end - previous))
        previous = end
        if (sections[i + 1]?.[column] === kind || !total) continue
        const at = end * total
        const points = [start]
        while (edge < coords.length && lengths[edge] < at) {
            points.push([coords[edge][0], coords[edge][1]])
            edge++
        }
        const a = coords[edge - 1],
            b = coords[edge]
        const t = (at - lengths[edge - 1]) / (lengths[edge] - lengths[edge - 1] || 1)
        start = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
        points.push(start)
        features.push(lineOf(points, { pattern: types[kind][1] }))
    }
    const legend = [...shares]
        .sort((a, b) => b[1] - a[1])
        .map(([kind, share]) => ({ label: types[kind][0], pattern: types[kind][1], share }))
    return { features, legend }
}
