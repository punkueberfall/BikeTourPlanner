import { metres, type Point3, type Route } from './routing'

const escapeXml = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

export function toGpx(name: string, coords: Point3[]): string {
    const points = coords.map(c => `<trkpt lat="${c[1]}" lon="${c[0]}"><ele>${c[2].toFixed(1)}</ele></trkpt>`)
    return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="BikeTourPlanner" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>${escapeXml(name)}</name></metadata>
<trk><name>${escapeXml(name)}</name><type>cycling</type><trkseg>
${points.join('\n')}
</trkseg></trk>
</gpx>
`
}

export interface ImportedTrack {
    name: string
    /** YYYY-MM-DD when the file has timestamps, i.e. it was recorded */
    date: string | null
    route: Route
}

function parseFinite(raw: string | null | undefined): number {
    if (raw == null || raw.trim() === '') return NaN
    const n = Number(raw)
    return Number.isFinite(n) ? n : NaN
}

function findTrackDate(doc: Document, points: Element[]): string | null {
    for (const p of points) {
        const raw = p.getElementsByTagName('time')[0]?.textContent?.trim()
        if (!raw) continue
        const t = new Date(raw)
        if (!Number.isNaN(t.getTime())) return localDate(t)
    }
    const meta = doc.getElementsByTagName('metadata')[0]?.getElementsByTagName('time')[0]?.textContent?.trim()
    if (meta) {
        const t = new Date(meta)
        if (!Number.isNaN(t.getTime())) return localDate(t)
    }
    return null
}

export function fromGpx(xml: string, fallbackName: string): ImportedTrack {
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    if (doc.getElementsByTagName('parsererror').length) throw new Error('Das ist keine gültige GPX-Datei.')
    let points = Array.from(doc.getElementsByTagName('trkpt'))
    if (!points.length) points = Array.from(doc.getElementsByTagName('rtept'))
    const coords: Point3[] = []
    for (const p of points) {
        const lon = parseFinite(p.getAttribute('lon'))
        const lat = parseFinite(p.getAttribute('lat'))
        const ele = parseFinite(p.getElementsByTagName('ele')[0]?.textContent)
        if (Math.abs(lon) <= 180 && Math.abs(lat) <= 90)
            coords.push([lon, lat, Number.isFinite(ele) ? ele : (coords[coords.length - 1]?.[2] ?? 0)])
    }
    if (coords.length < 2) throw new Error('In der GPX-Datei steht keine Strecke.')
    let distance = 0
    for (let i = 1; i < coords.length; i++) distance += metres(coords[i - 1], coords[i])
    const track = Array.from(doc.getElementsByTagName('trk'))[0] ?? doc
    return {
        name: track.getElementsByTagName('name')[0]?.textContent?.trim().slice(0, 80) || fallbackName,
        date: findTrackDate(doc, points),
        route: { coords: thin(coords), distance, ...climbing(coords), surface: {}, facts: null },
    }
}

/** A recording has a point per second; one every 25 m keeps the line and the elevation at a third of the size. */
function thin(coords: Point3[]): Point3[] {
    let last = coords[0]
    return coords.filter((c, i) => {
        if (i > 0 && i < coords.length - 1 && metres(last, c) < 25) return false
        last = c
        return true
    })
}

/** Counts a change only once it exceeds 5 m, so that GPS noise does not add up. */
export function climbing(coords: Point3[]): { ascend: number; descend: number } {
    let ascend = 0
    let descend = 0
    let reference = coords[0][2]
    for (const c of coords) {
        const change = c[2] - reference
        if (Math.abs(change) < 5) continue
        if (change > 0) ascend += change
        else descend -= change
        reference = c[2]
    }
    return { ascend, descend }
}

export function localDate(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
