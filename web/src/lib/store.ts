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
        const previous = loadSyncUser()
        const first = localStorage.getItem('first-sync-user') || previous || user
        if (!localStorage.getItem('first-sync-user')) localStorage.setItem('first-sync-user', first)
        localStorage.setItem('sync-user', user)
        if (!user || user !== first) return
        // Only this version's explicit guest namespace is eligible. A failed copy
        // leaves its source available for retry, and a private value always wins.
        for (const name of ['draft', 'viewport', 'rider', 'rider-updated-at']) {
            const source = privateKey(name, '')
            const target = privateKey(name, user)
            const value = localStorage.getItem(source)
            if (value === null || localStorage.getItem(target) !== null) continue
            localStorage.setItem(target, value)
            if (localStorage.getItem(source) === value) localStorage.removeItem(source)
        }
    } catch {
        // private mode or full storage
    }
}

function readRecord(key: string): Record<string, unknown> {
    try {
        const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
        return isRecord(raw) ? raw : {}
    } catch {
        return {}
    }
}

/** Never infer ownership of legacy global data from a timestamp or the active account.
 * Use the owner of the displayed data for writes, even when another tab has switched accounts. */
export function privateKey(name: string, owner = loadSyncUser()): string {
    return owner ? `${name}:${owner}` : `guest:${name}`
}

/** Everyone who signs in on this browser has their own tours; the first account keeps the original names. */
export function accountKey(user = loadSyncUser()): string {
    return !user || user === localStorage.getItem('first-sync-user') ? '' : `:${user}`
}

const TOUR_STORES = ['tours', 'deleted-tours']
const DELETION_KEY = 'all'
const opened = new Map<string, Promise<IDBDatabase>>()

export class TourDatabaseBlockedError extends Error {
    constructor() {
        super('Schließe andere Tabs mit dem Tourenplaner und lade diese Seite neu.')
    }
}

function database(account = accountKey()): Promise<IDBDatabase> {
    const name = `bike-tour-planner${account}`
    const existing = opened.get(name)
    if (existing) return existing
    const db = new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name, 2)
        let blocked = false
        let upgradeError: unknown
        request.onupgradeneeded = event => {
            const tx = request.transaction!
            if (blocked) {
                tx.abort()
                return
            }
            try {
                if (event.oldVersion === 0) request.result.createObjectStore('tours', { keyPath: 'id' })
                const deleted = request.result.createObjectStore('deleted-tours')
                const legacy = legacyDeletions(account)
                if (Object.keys(legacy).length) deleted.put(legacy, DELETION_KEY)
            } catch (error) {
                upgradeError = error
                tx.abort()
            }
        }
        request.onblocked = () => {
            blocked = true
            reject(new TourDatabaseBlockedError())
        }
        request.onsuccess = () => {
            const db = request.result
            if (blocked) {
                db.close()
                return
            }
            db.onversionchange = () => {
                db.close()
                forget()
            }
            db.onclose = forget
            resolve(db)
        }
        request.onerror = () => reject(upgradeError ?? request.error)
    })
    const forget = () => {
        if (opened.get(name) === db) opened.delete(name)
    }
    opened.set(name, db)
    void db.catch(forget)
    return db
}

const newestFirst = (tours: Tour[]) => tours.sort((a, b) => b.createdAt.localeCompare(a.createdAt))

const requestResult = <T>(request: IDBRequest<T>): Promise<T> =>
    new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
    })

export async function loadTours(account?: string): Promise<Tour[]> {
    const db = await database(account)
    return newestFirst(await requestResult(db.transaction('tours').objectStore('tours').getAll()))
}

/** Reads the tours and their deletion markers from the same committed database state. */
export async function loadTourSnapshot(account?: string): Promise<{ tours: Tour[]; deleted: Record<string, string> }> {
    const db = await database(account)
    const tx = db.transaction(TOUR_STORES)
    const committed = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error ?? new DOMException('Reading the tours was aborted.', 'AbortError'))
    })
    const [tours, deleted] = await Promise.all([
        requestResult<Tour[]>(tx.objectStore('tours').getAll()),
        requestResult<Record<string, string> | undefined>(tx.objectStore('deleted-tours').get(DELETION_KEY)),
        committed,
    ])
    return { tours: newestFirst(tours), deleted: deleted ?? {} }
}

/**
 * Stores the list that `change` returns together with its edits to `deleted`. Resolves after both have been committed.
 */
export async function changeTours(
    change: (stored: Tour[], deleted: Record<string, string>) => Tour[],
    account?: string,
): Promise<Tour[]> {
    const db = await database(account)
    return new Promise((resolve, reject) => {
        const tx = db.transaction(TOUR_STORES, 'readwrite')
        const store = tx.objectStore('tours')
        const markers = tx.objectStore('deleted-tours')
        const all: IDBRequest<Tour[]> = store.getAll()
        const deleted: IDBRequest<Record<string, string> | undefined> = markers.get(DELETION_KEY)
        let next: Tour[] = []
        let failure: unknown
        // The marker request follows getAll, so both results are ready while the transaction is active.
        deleted.onsuccess = () => {
            try {
                const before = new Map(all.result.map(t => [t.id, t]))
                const beforeDeleted = deleted.result ?? {}
                const nextDeleted: Record<string, string> = Object.assign(Object.create(null), beforeDeleted)
                next = change(all.result, nextDeleted)
                for (const t of next) {
                    if (before.get(t.id) !== t) store.put(t)
                    before.delete(t.id)
                }
                for (const id of before.keys()) store.delete(id)
                const entries = Object.entries(nextDeleted)
                if (
                    entries.length !== Object.keys(beforeDeleted).length ||
                    entries.some(([id, at]) => beforeDeleted[id] !== at)
                )
                    markers.put(nextDeleted, DELETION_KEY)
            } catch (error) {
                failure = error
                // A failed request may already have aborted the transaction.
                try {
                    tx.abort()
                } catch {
                    reject(failure)
                }
            }
        }
        tx.oncomplete = () => resolve(newestFirst(next))
        tx.onabort = () =>
            reject(failure ?? tx.error ?? new DOMException('Saving the tours was aborted.', 'AbortError'))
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

const BACKUP_VERSION = 1
export const toBackup = (tours: Tour[]) => JSON.stringify({ app: 'bike-tour-planner', version: BACKUP_VERSION, tours })

const WAYS_SET = new Set<string>(['any', 'quiet', 'side', 'bike', 'bikeonly'])
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isNonNeg = (v: unknown): v is number => isNumber(v) && v >= 0
export const isDate = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && /^\d{4}-\d\d-\d\d/.test(v)
export const isSafeKey = (k: string) => k.length > 0 && k.length <= 160 && !FORBIDDEN_KEYS.has(k)
const isLonLat = (p: unknown): p is Point2 =>
    Array.isArray(p) && isNumber(p[0]) && isNumber(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90

function isStringRecord(value: unknown, maxEntries: number, validValue: (value: unknown) => boolean): boolean {
    if (!isRecord(value)) return false
    const entries = Object.entries(value)
    return entries.length <= maxEntries && entries.every(([key, value]) => isSafeKey(key) && validValue(value))
}

/** Keep these field constraints in step with isTour in nas/sync.mjs. */
export function isTour(t: unknown): t is Tour {
    if (!isRecord(t)) return false
    if (
        typeof t.id !== 'string' ||
        !isSafeKey(t.id) ||
        t.id.length > 128 ||
        typeof t.name !== 'string' ||
        t.name.length > 200 ||
        !isDate(t.createdAt) ||
        (t.updatedAt !== undefined && !isDate(t.updatedAt)) ||
        typeof t.typeId !== 'string' ||
        t.typeId.length > 40 ||
        !isNumber(t.fidelity) ||
        t.fidelity < 0 ||
        t.fidelity > 100
    )
        return false
    if (t.ways !== undefined && (typeof t.ways !== 'string' || !WAYS_SET.has(t.ways))) return false
    if (!Array.isArray(t.rides) || t.rides.length > 2000 || !t.rides.every(isDate)) return false
    if (t.rideChanges !== undefined && !isStringRecord(t.rideChanges, 4000, isDate)) return false
    if (
        !Array.isArray(t.strokes) ||
        t.strokes.length > 2000 ||
        !t.strokes.every(s => Array.isArray(s) && s.length <= 50_000 && s.every(isLonLat))
    )
        return false
    const r = t.route
    if (!isRecord(r)) return false
    const { distance } = r
    if (!isNonNeg(distance) || !isNonNeg(r.ascend) || !isNonNeg(r.descend)) return false
    if (!isRecord(r.surface) || Object.keys(r.surface).length > 20) return false
    if (!Array.isArray(r.coords) || r.coords.length < 2 || r.coords.length > 200_000) return false
    if (!r.coords.every(c => isLonLat(c) && isNumber((c as unknown[])[2]))) return false
    if (r.placeNames !== undefined && !isStringRecord(r.placeNames, 500, v => typeof v === 'string' && v.length <= 160))
        return false
    if (r.sections !== undefined) {
        if (!Array.isArray(r.sections) || r.sections.length > 200_000) return false
        let previous = 0
        for (const section of r.sections) {
            if (!Array.isArray(section) || section.length !== 3) return false
            const [end, ground, road] = section
            if (!isNumber(end) || end <= previous || end > 1) return false
            if (!['paved', 'blocks', 'gravel', 'natural', 'unknown'].includes(ground)) return false
            if (!['main', 'regional', 'local', 'cycle', 'track', 'path', 'unknown'].includes(road)) return false
            previous = end
        }
        if (previous !== 1) return false
    }
    if (r.walking !== undefined) {
        if (!Array.isArray(r.walking)) return false
        let previousEnd = 0
        for (const span of r.walking) {
            if (!isRecord(span) || !isNonNeg(span.from) || !isNonNeg(span.to)) return false
            if (span.from < previousEnd || span.from >= span.to || span.to > distance) return false
            previousEnd = span.to
        }
    }
    return true
}

/** A stroke without points crashes the planner. Dropped rather than rejected: such tours may already be stored or synced. */
export const dropEmptyStrokes = (strokes: Stroke[]) => strokes.filter(s => s.length)

export function tourLabel(tour: unknown): string {
    if (!isRecord(tour)) return ''
    const label = typeof tour.name === 'string' && tour.name.trim() ? tour.name.trim() : tour.id
    return typeof label === 'string' && label ? `„${label.slice(0, 80)}${label.length > 80 ? '…' : ''}“` : ''
}

export function parseBackup(json: string): Tour[] {
    let data: unknown
    try {
        data = JSON.parse(json)
    } catch {
        throw new Error('Die Datei ist kein gültiges Backup.')
    }
    if (!isRecord(data) || data.app !== 'bike-tour-planner' || !Array.isArray(data.tours))
        throw new Error('Die Datei ist kein gültiges Backup.')
    if (data.version !== BACKUP_VERSION) throw new Error('Diese Backup-Version wird nicht unterstützt.')
    const tours: Tour[] = []
    for (const [index, t] of data.tours.entries()) {
        if (!isTour(t)) {
            const label = tourLabel(t)
            throw new Error(`Ungültige Tourdaten im Backup bei Eintrag ${index + 1}${label ? ` (${label})` : ''}.`)
        }
        tours.push({ ...t, strokes: dropEmptyStrokes(t.strokes) })
    }
    return tours
}

/** Theme and lookups belong to the device, FTP and weight to the account `owner`. */
export interface Settings {
    owner: string
    theme: 'auto' | 'light' | 'dark'
    ftp: number
    weight: number
    /** send route coordinates to external services without being asked (place names, closure checks) */
    lookups: boolean
}

const DEFAULTS: Settings = { owner: '', theme: 'auto', ftp: 200, weight: 75, lookups: true }

export function loadSettings(owner = loadSyncUser()): Settings {
    try {
        const rider = readRecord(privateKey('rider', owner))
        const raw = readRecord(localStorage.getItem('device-settings') === null ? 'settings' : 'device-settings')
        const theme = raw.theme === 'light' || raw.theme === 'dark' || raw.theme === 'auto' ? raw.theme : DEFAULTS.theme
        const ftp = isNumber(rider.ftp) && rider.ftp >= 80 && rider.ftp <= 500 ? rider.ftp : DEFAULTS.ftp
        const weight =
            isNumber(rider.weight) && rider.weight >= 40 && rider.weight <= 160 ? rider.weight : DEFAULTS.weight
        return { owner, theme, ftp, weight, lookups: raw.lookups !== false }
    } catch {
        return DEFAULTS
    }
}

export function saveSettings({ owner, theme, lookups, ftp, weight }: Settings) {
    try {
        const riderKey = privateKey('rider', owner)
        localStorage.setItem('device-settings', JSON.stringify({ theme, lookups }))
        localStorage.setItem(riderKey, JSON.stringify({ ftp, weight }))
    } catch {
        // private mode or full storage: the settings still apply until the page is closed
    }
}

export interface Viewport {
    center: Point2
    zoom: number
}

export function loadViewport(owner?: string): Viewport | null {
    try {
        const raw: unknown = JSON.parse(localStorage.getItem(privateKey('viewport', owner)) ?? 'null')
        if (!isRecord(raw) || !isLonLat(raw.center) || !isNumber(raw.zoom) || raw.zoom < 1 || raw.zoom > 20) return null
        return { center: raw.center, zoom: raw.zoom }
    } catch {
        return null
    }
}

export function saveViewport(viewport: Viewport, owner?: string) {
    if (!isLonLat(viewport.center) || !isNumber(viewport.zoom) || viewport.zoom < 1 || viewport.zoom > 20) return
    try {
        localStorage.setItem(privateKey('viewport', owner), JSON.stringify(viewport))
    } catch {
        // private mode or full storage
    }
}

/** Import the legacy account's deletions as part of the one-time IndexedDB upgrade. */
function legacyDeletions(account: string): Record<string, string> {
    // If access itself fails, let the upgrade abort so the import can be retried.
    const value = localStorage.getItem(`deleted-tours${account}`)
    try {
        const raw: unknown = JSON.parse(value ?? '{}')
        if (!isRecord(raw)) return {}
        return Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, string] => isDate(entry[1])))
    } catch {
        return {}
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

export function loadRiderUpdatedAt(owner?: string): string {
    try {
        const v = localStorage.getItem(privateKey('rider-updated-at', owner)) ?? ''
        return isDate(v) ? v : ''
    } catch {
        return ''
    }
}

export function saveRiderUpdatedAt(iso: string, owner?: string) {
    try {
        localStorage.setItem(privateKey('rider-updated-at', owner), iso)
    } catch {
        // private mode or full storage
    }
}
