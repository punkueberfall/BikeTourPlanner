import { isDate } from './tourContract'
import { type Walk, metres, type Point3, type Route } from './routing'

const escapeXml = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

export function toGpx(name: string, coords: Point3[], walking: Walk[] = []): string {
    const desc = walking.length
        ? '<desc>Fahrrad schieben: ' +
          walking.map(w => Math.floor(w.from) + '–' + Math.ceil(w.to) + ' m ab Start').join(', ') +
          '</desc>'
        : ''
    const points = coords.map(c => `<trkpt lat="${c[1]}" lon="${c[0]}"><ele>${c[2].toFixed(1)}</ele></trkpt>`)
    return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="BikeTourPlanner" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>${escapeXml(name)}</name></metadata>
<trk><name>${escapeXml(name)}</name>${desc}<type>${walking.length ? 'cycling and walking' : 'cycling'}</type><trkseg>
${points.join('\n')}
</trkseg></trk>
</gpx>
`
}

export interface ImportedTrack {
    name: string
    /** Local YYYY-MM-DD of the first timestamped track point, or null for a plan. */
    date: string | null
    route: Route
}

function parseFinite(raw: string | null | undefined): number {
    if (raw == null || raw.trim() === '') return NaN
    const n = Number(raw)
    return Number.isFinite(n) ? n : NaN
}

const childrenNamed = (parent: Element, name: string) =>
    Array.from(parent.children).filter(child => child.localName === name)

function pointDate(point: Element): string | null {
    // Route points can have a planned schedule and metadata can date the export.
    if (point.localName !== 'trkpt') return null
    const raw = childrenNamed(point, 'time')[0]?.textContent?.trim()
    if (!isDate(raw)) return null
    const time = new Date(raw)
    return Number.isNaN(time.getTime()) ? null : localDate(time)
}

function importSegment(points: Element[], name: string): ImportedTrack | null {
    const valid = points.flatMap(point => {
        const lon = parseFinite(point.getAttribute('lon'))
        const lat = parseFinite(point.getAttribute('lat'))
        if (Math.abs(lon) > 180 || Math.abs(lat) > 90 || !Number.isFinite(lon) || !Number.isFinite(lat)) return []
        return [{ point, lon, lat, ele: parseFinite(childrenNamed(point, 'ele')[0]?.textContent) }]
    })
    if (valid.length < 2) return null

    // Recordings often start before the first elevation is known.
    let known = valid.find(({ ele }) => Number.isFinite(ele))?.ele ?? 0
    let date: string | null = null
    const coords: Point3[] = valid.map(({ point, lon, lat, ele }) => {
        if (Number.isFinite(ele)) known = ele
        date ??= pointDate(point)
        return [lon, lat, known]
    })
    let distance = 0
    for (let i = 1; i < coords.length; i++) distance += metres(coords[i - 1], coords[i])
    return { name, date, route: { coords: thin(coords), distance, ...climbing(coords), surface: {}, facts: null } }
}

/** Each track segment becomes its own tour, with no joining line or statistics across GPX breaks. */
export function fromGpx(xml: string, fallbackName: string): ImportedTrack[] {
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    const root = doc.documentElement
    if (root.localName !== 'gpx' || doc.getElementsByTagName('parsererror').length)
        throw new Error('Das ist keine gültige GPX-Datei.')

    const nameOf = (track: Element) =>
        childrenNamed(track, 'name')[0]?.textContent?.trim() || fallbackName.trim() || 'Strecke'
    const imported = childrenNamed(root, 'trk')
        .flatMap(track => {
            const name = nameOf(track)
            return childrenNamed(track, 'trkseg').map(segment => importSegment(childrenNamed(segment, 'trkpt'), name))
        })
        .filter(track => track !== null)
    if (!imported.length) {
        for (const route of childrenNamed(root, 'rte')) {
            const track = importSegment(childrenNamed(route, 'rtept'), nameOf(route))
            if (track) imported.push(track)
        }
    }
    if (!imported.length) throw new Error('In der GPX-Datei steht keine Strecke.')

    return imported.map((track, i) => {
        const suffix = imported.length > 1 ? ` (${i + 1}/${imported.length})` : ''
        return { ...track, name: track.name.slice(0, 80 - suffix.length) + suffix }
    })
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
