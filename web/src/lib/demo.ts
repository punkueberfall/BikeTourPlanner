import type { RouteFacts } from './rideTypes'
import type { Section } from './sections'

/** Opt-in static browser demo (e.g. GitHub Pages) without a running BRouter or NAS sync server. */
export const demoMode = import.meta.env.VITE_DEMO_MODE === '1'

type Pt2 = [number, number]
type Pt3 = [number, number, number]

export interface DemoRouteShape {
    coords: Pt3[]
    sections: Section[]
    distance: number
    ascend: number
    descend: number
    surface: Record<string, number>
    facts: RouteFacts
    stops: { point: Pt2; name: string; at: number }[]
    placeNames: Record<string, string>
}

const RAD = Math.PI / 180

function segmentMetres(a: readonly number[], b: readonly number[]): number {
    return Math.hypot((a[0] - b[0]) * Math.cos(((a[1] + b[1]) / 2) * RAD), a[1] - b[1]) * 111_320
}

/** Smoothly subdivides anchor coordinates so elevation panorama, slope coloring, and scrubbing feel lifelike. */
function interpolateTrack(anchors: Pt3[], stepMetres = 450): Pt3[] {
    const out: Pt3[] = [anchors[0]]
    for (let i = 1; i < anchors.length; i++) {
        const prev = anchors[i - 1]
        const next = anchors[i]
        const dist = segmentMetres(prev, next)
        const pieces = Math.max(1, Math.min(28, Math.round(dist / stepMetres)))
        for (let k = 1; k <= pieces; k++) {
            const t = k / pieces
            const ease = (1 - Math.cos(t * Math.PI)) / 2
            out.push([
                Number((prev[0] + (next[0] - prev[0]) * t).toFixed(5)),
                Number((prev[1] + (next[1] - prev[1]) * t).toFixed(5)),
                Math.round(prev[2] + (next[2] - prev[2]) * ease),
            ])
        }
    }
    return out
}

export function summarizeDemoTrack(
    anchors: Pt3[],
    sections: Section[],
    pavedShare: number,
    unpavedShare: number,
    cyclewayShare: number,
    networkShare: number,
    mainShare: number,
    busyShare: number,
    stopLabels: { index: number; name: string }[],
): DemoRouteShape {
    const coords = interpolateTrack(anchors)
    let distance = 0
    let ascend = 0
    let descend = 0
    const cumulative = [0]
    for (let i = 1; i < coords.length; i++) {
        distance += segmentMetres(coords[i - 1], coords[i])
        cumulative.push(distance)
        const dz = coords[i][2] - coords[i - 1][2]
        if (dz > 0) ascend += dz
        else descend += -dz
    }
    distance = Math.round(distance)
    ascend = Math.round(ascend)
    descend = Math.round(descend)

    const stops: { point: Pt2; name: string; at: number }[] = []
    const placeNames: Record<string, string> = {}
    let searchFrom = 0
    for (const label of stopLabels) {
        const target = anchors[label.index]
        let best = searchFrom
        let bestDist = Infinity
        for (let i = searchFrom; i < coords.length; i++) {
            const d = segmentMetres(coords[i], target)
            if (d < bestDist) {
                bestDist = d
                best = i
            }
        }
        searchFrom = best
        const pt: Pt2 = [coords[best][0], coords[best][1]]
        stops.push({ point: pt, name: label.name, at: Math.min(distance, Math.round(cumulative[best])) })
        placeNames[`${pt[0].toFixed(3)},${pt[1].toFixed(3)}`] = label.name
    }

    const paved = Math.round(distance * pavedShare)
    const unpaved = Math.round(distance * unpavedShare)
    const km = Math.max(0.1, distance / 1000)
    const facts: RouteFacts = {
        paved: pavedShare,
        unpaved: unpavedShare,
        busy: busyShare,
        main: mainShare,
        cycleway: cyclewayShare,
        network: networkShare,
        climbPerKm: ascend / km,
        turnsPerKm: 1.4,
    }

    return {
        coords,
        sections,
        distance,
        ascend,
        descend,
        surface: { paved, unpaved },
        facts,
        stops,
        placeNames,
    }
}

/** Smooth offline preview route for user-drawn sketches in static demo mode (no BRouter server required). */
export function buildDemoRoute(points: Pt2[], typeId: string): DemoRouteShape {
    const safe: Pt2[] =
        points.length >= 2
            ? points
            : [
                  [15.4386, 47.0707],
                  [15.4685, 47.1492],
              ]
    const hillAmp =
        typeId === 'huegelig' ? 140 : typeId === 'gravel' ? 90 : typeId === 'crit' || typeId === 'tt' ? 18 : 55
    const anchors: Pt3[] = safe.map((pt, i) => {
        const t = i / Math.max(1, safe.length - 1)
        const elev = Math.round(355 + Math.sin(t * Math.PI) * hillAmp + Math.sin(t * Math.PI * 3) * (hillAmp * 0.22))
        return [pt[0], pt[1], elev]
    })
    const unpaved = typeId === 'gravel' ? 0.45 : typeId === 'tour' || typeId === 'genuss' ? 0.12 : 0.04
    const paved = Number((1 - unpaved).toFixed(2))
    const sections: Section[] =
        unpaved > 0.25
            ? [
                  [0.3, 'paved', 'local'],
                  [0.75, 'gravel', 'track'],
                  [1, 'paved', 'cycle'],
              ]
            : [
                  [0.45, 'paved', 'cycle'],
                  [0.8, 'paved', 'local'],
                  [1, 'paved', 'cycle'],
              ]
    return summarizeDemoTrack(anchors, sections, paved, unpaved, 0.45, 0.55, 0.12, 0.02, [])
}
