import type { WaysId } from './rideTypes'
import type { Route } from './routing'
import type { Stroke } from './sketch'

export interface Tour {
    id: string
    name: string
    createdAt: string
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
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')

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

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d\d-\d\d/.test(v)

function isTour(t: any): t is Tour {
    return (
        !!t &&
        typeof t.id === 'string' &&
        typeof t.name === 'string' &&
        isDate(t.createdAt) &&
        typeof t.typeId === 'string' &&
        isNumber(t.fidelity) &&
        Array.isArray(t.rides) &&
        t.rides.every(isDate) &&
        Array.isArray(t.strokes) &&
        t.strokes.every((s: any) => Array.isArray(s) && s.every((p: any) => isNumber(p?.[0]) && isNumber(p?.[1]))) &&
        [t.route?.distance, t.route?.ascend, t.route?.descend].every(isNumber) &&
        !!t.route.surface &&
        typeof t.route.surface === 'object' &&
        Array.isArray(t.route.coords) &&
        t.route.coords.length > 1 &&
        t.route.coords.every((c: any) => isNumber(c?.[0]) && isNumber(c?.[1]) && isNumber(c?.[2]))
    )
}

export function parseBackup(json: string): Tour[] {
    let data: any
    try {
        data = JSON.parse(json)
    } catch {
        throw new Error('Die Datei ist kein gültiges Backup.')
    }
    if (data?.app !== 'bike-tour-planner' || !Array.isArray(data.tours) || !data.tours.every(isTour))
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
        return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('settings') ?? '{}') }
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
