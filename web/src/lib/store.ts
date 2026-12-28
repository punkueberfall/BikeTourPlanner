import type { WaysId } from './rideTypes'
import type { Point2, Route } from './routing'
import type { Stroke } from './sketch'

export interface Tour {
    id: string
    name: string
    createdAt: string
    /** last modification timestamp (ISO); falls back to createdAt for older tours */
    updatedAt?: string
    typeId: string
    strokes: Stroke[]
    fidelity: number
    ways?: WaysId
    /** what tours stored before there were several kinds of ways */
    quiet?: boolean
    route: Route
    /** dates (YYYY-MM-DD) on which the tour was ridden; empty = still planned */
    rides: string[]
    /** when a day was last added to or removed from `rides` (ISO), so that a sync does not bring removed rides back */
    rideChanges?: Record<string, string>
}

export const storedWays = (t: { ways?: WaysId; quiet?: boolean }): WaysId => t.ways ?? (t.quiet ? 'quiet' : 'any')

/** crypto.randomUUID only exists on HTTPS and localhost, but the app may run on a NAS over plain HTTP. */
export const newId = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')

/** The signed-in account as the sync server last reported it; empty without one. */
export function loadSyncUser(): string {
    try {
        return localStorage.getItem('sync-user') ?? ''
    } catch {
        return ''
    }
}

export function saveSyncUser(user: string) {
    try {
        localStorage.setItem('sync-user', user)
        if (!localStorage.getItem('first-sync-user')) localStorage.setItem('first-sync-user', user)
    } catch {
        // private mode or full storage
    }
}

/** Everyone who signs in on this browser has their own tours; the first account keeps the original names. */
export function accountKey(): string {
    const user = loadSyncUser()
    return !user || user === localStorage.getItem('first-sync-user') ? '' : `:${user}`
}

const ownName = (name: string, account?: string) => name + (account ?? accountKey())

const opened = new Map<string, Promise<IDBDatabase>>()
function database(account?: string): Promise<IDBDatabase> {
    const name = ownName('bike-tour-planner', account)
    let db = opened.get(name)
    if (!db) {
        db = new Promise((resolve, reject) => {
            const request = indexedDB.open(name, 1)
            request.onupgradeneeded = () => request.result.createObjectStore('tours', { keyPath: 'id' })
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => {
                opened.delete(name)
                reject(request.error)
            }
        })
        opened.set(name, db)
    }
    return db
}

const newestFirst = (tours: Tour[]) => tours.sort((a, b) => b.createdAt.localeCompare(a.createdAt))

export async function loadTours(account?: string): Promise<Tour[]> {
    const db = await database(account)
    return new Promise((resolve, reject) => {
        const request = db.transaction('tours').objectStore('tours').getAll()
        request.onsuccess = () => resolve(newestFirst(request.result))
        request.onerror = () => reject(request.error)
    })
}

/**
 * Turns the stored tours into the list that `change` returns, in one transaction, so that another tab cannot write in
 * between. Resolves once it is committed, so a reported save is really on disk.
 */
export async function changeTours(change: (stored: Tour[]) => Tour[], account?: string): Promise<Tour[]> {
    const db = await database(account)
    return new Promise((resolve, reject) => {
        const tx = db.transaction('tours', 'readwrite')
        const store = tx.objectStore('tours')
        const all: IDBRequest<Tour[]> = store.getAll()
        let next: Tour[] = []
        all.onsuccess = () => {
            const before = new Map(all.result.map(t => [t.id, t]))
            next = change(all.result)
            for (const t of next) {
                if (before.get(t.id) !== t) store.put(t)
                before.delete(t.id)
            }
            for (const id of before.keys()) store.delete(id)
        }
        tx.oncomplete = () => resolve(newestFirst(next))
        tx.onerror = tx.onabort = () => reject(tx.error)
    })
}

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

/**
 * Puts a saved plan into the list. It replaces the tour `tourId`, unless that one was ridden and the route differs:
 * a ridden tour is history, so the plan is then added as a new tour and the statistics stay true.
 */
export function savePlanned(all: Tour[], tourId: string | null | undefined, plan: Tour) {
    const existing = all.find(t => t.id === tourId)
    const forked = !!existing?.rides.length && !sameRoute(existing.route, plan.route)
    if (!existing || forked) return { tours: [...all, plan], tour: plan, forked }
    const { id, createdAt, rides, rideChanges } = existing
    const tour: Tour = { ...plan, id, createdAt, rides, ...(rideChanges && { rideChanges }) }
    return { tours: all.map(t => (t === existing ? tour : t)), tour, forked }
}

/** Stamps an edited tour and the days whose rides changed. */
export function editTour(before: Tour, after: Tour, now = new Date().toISOString()): Tour {
    const count = (t: Tour, day: string) => t.rides.filter(d => d === day).length
    const days = [...before.rides, ...after.rides].filter(d => count(before, d) !== count(after, d))
    const rideChanges = { ...after.rideChanges, ...Object.fromEntries(days.map(d => [d, now])) }
    return { ...after, updatedAt: now, ...(days.length ? { rideChanges } : {}) }
}

export const toBackup = (tours: Tour[]) => JSON.stringify({ app: 'bike-tour-planner', version: 1, tours })

const WAYS_SET = new Set<string>(['any', 'quiet', 'side', 'bike', 'bikeonly'])
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isNonNeg = (v: unknown): v is number => isNumber(v) && v >= 0
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\d/.test(v)
const isLonLat = (p: unknown): p is Point2 =>
    Array.isArray(p) && isNumber(p[0]) && isNumber(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90

export function isTour(t: unknown): t is Tour {
    if (!isRecord(t)) return false
    if (
        typeof t.id !== 'string' ||
        !t.id.length ||
        typeof t.name !== 'string' ||
        !isDate(t.createdAt) ||
        (t.updatedAt !== undefined && !isDate(t.updatedAt)) ||
        typeof t.typeId !== 'string' ||
        !isNumber(t.fidelity) ||
        t.fidelity < 0 ||
        t.fidelity > 100
    )
        return false
    if (t.ways !== undefined && (typeof t.ways !== 'string' || !WAYS_SET.has(t.ways))) return false
    if (!Array.isArray(t.rides) || !t.rides.every(isDate)) return false
    if (
        t.rideChanges !== undefined &&
        (!isRecord(t.rideChanges) || !Object.entries(t.rideChanges).flat().every(isDate))
    )
        return false
    if (!Array.isArray(t.strokes) || !t.strokes.every(s => Array.isArray(s) && s.every(isLonLat))) return false
    const route = t.route
    if (!isRecord(route)) return false
    if (!isNonNeg(route.distance) || !isNonNeg(route.ascend) || !isNonNeg(route.descend)) return false
    if (!isRecord(route.surface)) return false
    if (!Array.isArray(route.coords) || route.coords.length < 2) return false
    if (!route.coords.every(c => isLonLat(c) && isNumber((c as unknown[])[2]))) return false
    if (
        route.placeNames !== undefined &&
        (!isRecord(route.placeNames) || !Object.values(route.placeNames).every(v => typeof v === 'string'))
    )
        return false
    return true
}

/** A stroke without points crashes the planner. Dropped rather than rejected: such tours may already be stored or synced. */
export const dropEmptyStrokes = (strokes: Stroke[]) => strokes.filter(s => s.length)

export function parseBackup(json: string): Tour[] {
    let data: unknown
    try {
        data = JSON.parse(json)
    } catch {
        throw new Error('Die Datei ist kein gültiges Backup.')
    }
    if (!isRecord(data) || data.app !== 'bike-tour-planner' || !Array.isArray(data.tours) || !data.tours.every(isTour))
        throw new Error('Die Datei ist kein gültiges Backup.')
    return data.tours.map(t => ({ ...t, strokes: dropEmptyStrokes(t.strokes) }))
}

export interface Settings {
    theme: 'auto' | 'light' | 'dark'
    ftp: number
    weight: number
    /** send route coordinates to external services without being asked (place names, closure checks) */
    lookups: boolean
}

const DEFAULTS: Settings = { theme: 'auto', ftp: 200, weight: 75, lookups: true }

export function loadSettings(): Settings {
    try {
        const raw = JSON.parse(localStorage.getItem('settings') ?? '{}')
        const theme = raw.theme === 'light' || raw.theme === 'dark' || raw.theme === 'auto' ? raw.theme : DEFAULTS.theme
        const ftp = isNumber(raw.ftp) && raw.ftp >= 80 && raw.ftp <= 500 ? raw.ftp : DEFAULTS.ftp
        const weight = isNumber(raw.weight) && raw.weight >= 40 && raw.weight <= 160 ? raw.weight : DEFAULTS.weight
        return { theme, ftp, weight, lookups: raw.lookups !== false }
    } catch {
        return DEFAULTS
    }
}

export function saveSettings(settings: Settings) {
    try {
        localStorage.setItem('settings', JSON.stringify(settings))
    } catch {
        // private mode or full storage: the settings still apply until the page is closed
    }
}

export interface Viewport {
    center: Point2
    zoom: number
}

export function loadViewport(): Viewport | null {
    try {
        const raw: unknown = JSON.parse(localStorage.getItem('viewport') ?? 'null')
        if (!isRecord(raw) || !isLonLat(raw.center) || !isNumber(raw.zoom) || raw.zoom < 1 || raw.zoom > 20) return null
        return { center: raw.center, zoom: raw.zoom }
    } catch {
        return null
    }
}

export function saveViewport(viewport: Viewport) {
    if (!isLonLat(viewport.center) || !isNumber(viewport.zoom) || viewport.zoom < 1 || viewport.zoom > 20) return
    try {
        localStorage.setItem('viewport', JSON.stringify(viewport))
    } catch {
        // private mode or full storage
    }
}

/** `account`: an `accountKey()` taken earlier, for writes that finish after the account may have changed. */
export function loadDeletedTours(account?: string): Record<string, string> {
    try {
        const raw: unknown = JSON.parse(localStorage.getItem('deleted-tours' + (account ?? accountKey())) ?? '{}')
        if (!isRecord(raw)) return {}
        const out: Record<string, string> = {}
        for (const [k, v] of Object.entries(raw)) if (isDate(v)) out[k] = v
        return out
    } catch {
        return {}
    }
}

export function saveDeletedTours(deleted: Record<string, string>, account?: string) {
    try {
        localStorage.setItem('deleted-tours' + (account ?? accountKey()), JSON.stringify(deleted))
    } catch {
        // private mode or full storage
    }
}

/** Writes only deletion-note changes whose entry is still identical to `before`; concurrent edits stay intact. */
export function saveMergedDeletions(before: Record<string, string>, merged: Record<string, string>, account: string) {
    const current = loadDeletedTours(account)
    for (const id of new Set([...Object.keys(before), ...Object.keys(merged)])) {
        if (current[id] !== before[id]) continue
        if (merged[id]) current[id] = merged[id]
        else delete current[id]
    }
    saveDeletedTours(current, account)
}

export function loadSyncToken(): string {
    try {
        return localStorage.getItem('sync-token') ?? ''
    } catch {
        return ''
    }
}

export function saveSyncToken(token: string) {
    try {
        if (token.trim()) localStorage.setItem('sync-token', token.trim())
        else localStorage.removeItem('sync-token')
    } catch {
        // private mode or full storage
    }
}

export function loadRiderUpdatedAt(): string {
    try {
        const v = localStorage.getItem('rider-updated-at') ?? ''
        return isDate(v) ? v : ''
    } catch {
        return ''
    }
}

export function saveRiderUpdatedAt(iso: string) {
    try {
        localStorage.setItem('rider-updated-at', iso)
    } catch {
        // private mode or full storage
    }
}
