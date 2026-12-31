// Shared by the browser and the Node sidecar. Keep this module dependency-free.
import type { Route } from './routing'

/** Same totals and every point within about a metre: equal endpoints and totals do not tell two paths apart. */
export function sameRoute(a: Route, b: Route): boolean {
    if (a === b) return true
    return (
        Math.round(a.distance) === Math.round(b.distance) &&
        Math.round(a.ascend) === Math.round(b.ascend) &&
        a.coords.length === b.coords.length &&
        a.coords.every(
            (p, i) =>
                Math.abs(p[0] - b.coords[i][0]) < 1e-5 &&
                Math.abs(p[1] - b.coords[i][1]) < 1e-5 &&
                Math.abs(p[2] - b.coords[i][2]) < 1, // elevation in metres
        )
    )
}

/** Tells versions of a tour apart (cyrb53); there is no crypto.subtle over plain HTTP. */
export const hashText = (text: string) => {
    let a = 0xdeadbeef
    let b = 0x41c6ce57
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i)
        a = Math.imul(a ^ c, 2654435761)
        b = Math.imul(b ^ c, 1597334677)
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
    return (b >>> 0).toString(36) + (a >>> 0).toString(36)
}

type Version = { createdAt: string; updatedAt?: string; id: string; route: Route; rides: string[] }

/** Keep the original ID on the ridden path. If both were ridden, use a stable tie break.
 * Split before unioning IDs so later syncs, tombstones and existing copies use normal merge rules. */
export function separatePlans<T extends Version>(
    left: Map<string, T>,
    right: Map<string, T>,
    valid: (t: T) => boolean = () => true,
    leftDeleted: Record<string, string> = {},
    rightDeleted: Record<string, string> = {},
) {
    const key = (t: T) => JSON.stringify([t.id, t.route.distance, t.route.ascend, t.route.coords])
    for (const [id, a] of [...left]) {
        const b = right.get(id)
        if (!b || !valid(a) || !valid(b) || (!a.rides.length && !b.rides.length) || sameRoute(a.route, b.route))
            continue
        const moveA = !a.rides.length || (b.rides.length > 0 && key(a) > key(b))
        const source = moveA ? left : right
        const plan = moveA ? a : b
        // An older version must not escape deletion under a fresh ID.
        const at = plan.updatedAt ?? plan.createdAt
        source.delete(id)
        if (
            (Object.hasOwn(leftDeleted, id) && leftDeleted[id] > at) ||
            (Object.hasOwn(rightDeleted, id) && rightDeleted[id] > at)
        )
            continue
        const base = 'plan-' + hashText(key(plan))
        let copy = base
        for (
            let i = 1;
            copy === id ||
            [left.get(copy), right.get(copy)].some(t => t && (!valid(t) || !sameRoute(t.route, plan.route)));
            i++
        )
            copy = base + '-' + i
        if (!source.has(copy)) source.set(copy, { ...plan, id: copy })
    }
}

export function isDay(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const date = new Date(value + 'T00:00:00Z')
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

// Older backups may contain a date without a time.
export function isDate(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        value.length <= 40 &&
        isDay(value.slice(0, 10)) &&
        (value.length === 10 ||
            (/^T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?$/.test(value.slice(10)) &&
                Number.isFinite(Date.parse(value))))
    )
}

export function validStops(stops: unknown, distance: number) {
    if (stops === undefined) return true
    let previous = 0
    return (
        Array.isArray(stops) &&
        stops.length <= 200000 &&
        stops.every(stop => {
            if (
                !stop ||
                !Array.isArray(stop.point) ||
                !Number.isFinite(stop.point[0]) ||
                Math.abs(stop.point[0]) > 180 ||
                !Number.isFinite(stop.point[1]) ||
                Math.abs(stop.point[1]) > 90 ||
                typeof stop.name !== 'string' ||
                !Number.isFinite(stop.at) ||
                stop.at < previous ||
                stop.at > distance + 0.001
            )
                return false
            previous = stop.at
            return true
        })
    )
}
