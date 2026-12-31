import { buildProfile, findClimbs } from './profile'
import { waysOf, type WaysId } from './rideTypes'
import { fetchRoute, metres, type Point2 } from './routing'
import { runPool } from './suggest'

export interface ClimbApproach {
    /** compass heading (0..360) of the foot relative to the summit (where the climb comes FROM) */
    fromHeading: number
    start: Point2
    summit: Point2
    coords: Point2[]
    /** metres */
    length: number
    /** metres of elevation gain */
    gain: number
    /** average grade in percent */
    grade: number
}

const RAD = Math.PI / 180
const BEARINGS = [0, 60, 120, 180, 240, 300]
const PROBE_KM = 6

function offset(origin: Point2, km: number, heading: number): Point2 {
    return [
        origin[0] + (km * Math.sin(heading * RAD)) / (111.32 * Math.cos(origin[1] * RAD)),
        origin[1] + (km * Math.cos(heading * RAD)) / 111.32,
    ]
}

function headingBetween(from: Point2, to: Point2): number {
    const dx = (to[0] - from[0]) * Math.cos(((from[1] + to[1]) / 2) * RAD)
    const dy = to[1] - from[1]
    return (Math.atan2(dx, dy) / RAD + 360) % 360
}

/**
 * Deduplicates climb approaches that converge onto the same final road up to the pass,
 * keeping the longer / higher-gain variant from the valley floor.
 */
export function deduplicateApproaches(candidates: ClimbApproach[], maxCount = 4): ClimbApproach[] {
    const sorted = [...candidates].sort((a, b) => b.gain - a.gain || b.length - a.length)
    const kept: ClimbApproach[] = []
    for (const c of sorted) {
        const cUpper = c.coords[Math.floor(c.coords.length * 0.65)] ?? c.start
        const cMid = c.coords[Math.floor(c.coords.length * 0.4)] ?? c.start
        const overlaps = kept.some(k => {
            const kUpper = k.coords[Math.floor(k.coords.length * 0.65)] ?? k.start
            const kMid = k.coords[Math.floor(k.coords.length * 0.4)] ?? k.start
            return metres(cUpper, kUpper) < 350 || metres(cMid, kMid) < 450 || metres(c.start, k.start) < 600
        })
        if (!overlaps) kept.push(c)
        if (kept.length >= maxCount) break
    }
    return kept
}

/**
 * Discovers the real cycling approaches climbing up to a pass / saddle / summit
 * by probing surrounding valley points via BRouter and extracting each final climb.
 */
export async function findApproaches(
    target: Point2,
    typeId: string,
    ways: WaysId = 'any',
    signal?: AbortSignal,
): Promise<ClimbApproach[]> {
    const extraCosts = [waysOf(ways).costs]
    const tasks = BEARINGS.map(bearing => async (): Promise<ClimbApproach | null> => {
        const probeStart = offset(target, PROBE_KM, bearing)
        const route = await fetchRoute(
            { points: [probeStart, target], typeId, flexible: false, extraCosts },
            signal,
            15_000,
        )
        const profile = buildProfile(route.coords, route.distance)
        const climbs = findClimbs(profile)
        const last = profile.position.length - 1
        // Pick the final climb whose summit reaches near the searched pass/saddle
        const reaching = [...climbs]
            .reverse()
            .find(
                c =>
                    metres(profile.position[c.to], target) <= 750 ||
                    last - c.to <= Math.max(4, Math.round(last * 0.12)),
            )
        if (!reaching) return null
        const coords = profile.position.slice(reaching.from, reaching.to + 1)
        if (coords.length < 2) return null
        const start = coords[0]
        const summit = coords[coords.length - 1]
        return {
            fromHeading: headingBetween(summit, start),
            start,
            summit,
            coords,
            length: reaching.length,
            gain: reaching.gain,
            grade: reaching.grade,
        }
    })

    const settled = await runPool(tasks, 4, signal)
    signal?.throwIfAborted()
    if (settled.every(r => r.status === 'rejected')) throw new Error('All approach requests failed')
    const found = settled.flatMap(r => (r.status === 'fulfilled' && r.value ? [r.value] : []))
    return deduplicateApproaches(found, 4)
}
