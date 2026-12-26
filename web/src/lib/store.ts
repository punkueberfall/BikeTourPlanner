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
}

export const storedWays = (t: { ways?: WaysId; quiet?: boolean }): WaysId => t.ways ?? (t.quiet ? 'quiet' : 'any')

/** crypto.randomUUID only exists on HTTPS and localhost, but the app may run on a NAS over plain HTTP. */
export const newId = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')

let opened: Promise<IDBDatabase> | undefined
function database(): Promise<IDBDatabase> {
    opened ??= new Promise((resolve, reject) => {
        const request = indexedDB.open('bike-tour-planner', 1)
        request.onupgradeneeded = () => request.result.createObjectStore('tours', { keyPath: 'id' })
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => {
            opened = undefined
            reject(request.error)
        }
    })
    return opened
}

/** Resolves once the transaction is committed, so a reported save is really on disk. */
async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>[]): Promise<T[]> {
    const db = await database()
    return new Promise((resolve, reject) => {
        const tx = db.transaction('tours', mode)
        const requests = work(tx.objectStore('tours'))
        tx.oncomplete = () => resolve(requests.map(r => r.result))
        tx.onerror = tx.onabort = () => reject(tx.error)
    })
}

export async function loadTours(): Promise<Tour[]> {
    const [tours] = await run<Tour[]>('readonly', s => [s.getAll()])
    return tours.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function putTours(tours: Tour[]): Promise<void> {
    await run('readwrite', s => tours.map(t => s.put(t)))
}

export async function deleteTour(id: string): Promise<void> {
    await run('readwrite', s => [s.delete(id)])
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

export function parseBackup(json: string): Tour[] {
    let data: unknown
    try {
        data = JSON.parse(json)
    } catch {
        throw new Error('Die Datei ist kein gültiges Backup.')
    }
    if (!isRecord(data) || data.app !== 'bike-tour-planner' || !Array.isArray(data.tours) || !data.tours.every(isTour))
        throw new Error('Die Datei ist kein gültiges Backup.')
    return data.tours
}

export interface Settings {
    theme: 'auto' | 'light' | 'dark'
    ftp: number
    weight: number
}

const DEFAULTS: Settings = { theme: 'auto', ftp: 200, weight: 75 }

export function loadSettings(): Settings {
    try {
        const raw = JSON.parse(localStorage.getItem('settings') ?? '{}')
        const theme = raw.theme === 'light' || raw.theme === 'dark' || raw.theme === 'auto' ? raw.theme : DEFAULTS.theme
        const ftp = isNumber(raw.ftp) && raw.ftp >= 80 && raw.ftp <= 500 ? raw.ftp : DEFAULTS.ftp
        const weight = isNumber(raw.weight) && raw.weight >= 40 && raw.weight <= 160 ? raw.weight : DEFAULTS.weight
        return { theme, ftp, weight }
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

export function loadDeletedTours(): Record<string, string> {
    try {
        const raw: unknown = JSON.parse(localStorage.getItem('deleted-tours') ?? '{}')
        if (!isRecord(raw)) return {}
        const out: Record<string, string> = {}
        for (const [k, v] of Object.entries(raw)) if (isDate(v)) out[k] = v
        return out
    } catch {
        return {}
    }
}

export function saveDeletedTours(deleted: Record<string, string>) {
    try {
        localStorage.setItem('deleted-tours', JSON.stringify(deleted))
    } catch {
        // private mode or full storage
    }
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
