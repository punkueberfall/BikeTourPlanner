import { isTour, type Tour } from './store'

export interface SyncRider {
    ftp: number
    weight: number
    updatedAt: string
}

export interface SyncPayload {
    version: 1
    tours: Tour[]
    deleted: Record<string, string>
    rider?: SyncRider
}

export type SyncResult =
    | { status: 'ok'; payload: SyncPayload; user?: string }
    | { status: 'unavailable' }
    | { status: 'other-user'; user: string }
    | { status: 'auth-expired'; message: string }
    | { status: 'unauthorized'; message: string }
    | { status: 'error'; message: string; offline: boolean }

const TOMBSTONE_TTL_MS = 90 * 24 * 3600 * 1000
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isSafeKey = (k: string) => k.length > 0 && k.length <= 160 && !FORBIDDEN_KEYS.has(k)
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\d/.test(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function parseSyncPayload(raw: unknown): SyncPayload | null {
    if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.tours) || !raw.tours.every(isTour)) return null
    if (!isRecord(raw.deleted)) return null
    const deleted: Record<string, string> = Object.create(null)
    for (const [k, v] of Object.entries(raw.deleted)) {
        if (!isSafeKey(k) || !isDate(v)) return null
        deleted[k] = v
    }
    let rider: SyncRider | undefined
    if (raw.rider !== undefined) {
        const r = raw.rider
        if (
            !isRecord(r) ||
            !isNum(r.ftp) ||
            r.ftp < 80 ||
            r.ftp > 500 ||
            !isNum(r.weight) ||
            r.weight < 40 ||
            r.weight > 160 ||
            !isDate(r.updatedAt)
        )
            return null
        rider = { ftp: r.ftp, weight: r.weight, updatedAt: r.updatedAt }
    }
    return {
        version: 1,
        tours: raw.tours,
        deleted,
        ...(rider ? { rider } : {}),
    }
}

const tourTimestamp = (t: Tour) => t.updatedAt ?? t.createdAt

/** For each day the side that changed it last decides; without a recorded change a ride on either side counts. */
function mergeRides(a: Tour, b: Tour): Pick<Tour, 'rides' | 'rideChanges'> {
    const rideChanges = { ...a.rideChanges }
    for (const [day, at] of Object.entries(b.rideChanges ?? {})) if (!(rideChanges[day] >= at)) rideChanges[day] = at
    const rides = [...new Set([...a.rides, ...b.rides])].sort().flatMap(day => {
        const [aAt, bAt] = [a.rideChanges?.[day] ?? '', b.rideChanges?.[day] ?? '']
        const [inA, inB] = [a.rides.filter(d => d === day), b.rides.filter(d => d === day)]
        return aAt > bAt || (aAt === bAt && inA.length >= inB.length) ? inA : inB
    })
    return { rides, ...(Object.keys(rideChanges).length ? { rideChanges } : {}) }
}

/** The newer version wins, rides and place names come from both. */
function mergeTour(l: Tour, r: Tour): Tour {
    const winner = tourTimestamp(r) > tourTimestamp(l) ? r : l
    const loser = winner === r ? l : r
    const placeNames =
        loser.route.placeNames || winner.route.placeNames
            ? { ...(loser.route.placeNames ?? {}), ...(winner.route.placeNames ?? {}) }
            : undefined
    return {
        ...winner,
        ...mergeRides(loser, winner),
        route: placeNames ? { ...winner.route, placeNames } : winner.route,
    }
}

export interface AddedCount {
    added: number
    merged: number
    same: number
}

/** Adds imported or restored tours without losing newer data; takes them off the list of deleted ones. */
export function addTours(stored: Tour[], incoming: Tour[], deleted: Record<string, string>, now: string) {
    const byId = new Map(stored.map(t => [t.id, t]))
    const count: AddedCount = { added: 0, merged: 0, same: 0 }
    for (const t of incoming) {
        const old = byId.get(t.id)
        const next = old ? mergeTour(old, t) : deleted[t.id] ? { ...t, updatedAt: now } : t
        if (!old) count.added++
        else if (JSON.stringify(next) === JSON.stringify(old)) count.same++
        else count.merged++
        byId.set(t.id, next)
        delete deleted[t.id]
    }
    return { tours: [...byId.values()], count }
}

/** Deterministic offline-first merge: per-tour LWW with ride-date & placeName union plus tombstones. */
export function mergeSync(local: SyncPayload, remote: SyncPayload, nowMs = Date.now()): SyncPayload {
    const localMap = new Map(local.tours.map(t => [t.id, t]))
    const remoteMap = new Map(remote.tours.map(t => [t.id, t]))
    const ids = new Set([
        ...localMap.keys(),
        ...remoteMap.keys(),
        ...Object.keys(local.deleted),
        ...Object.keys(remote.deleted),
    ])
    const cutoff = new Date(nowMs - TOMBSTONE_TTL_MS).toISOString()
    const tours: Tour[] = []
    const deleted: Record<string, string> = {}

    for (const id of ids) {
        const l = localMap.get(id)
        const r = remoteMap.get(id)
        const lDel = local.deleted[id]
        const rDel = remote.deleted[id]
        const delAt = lDel && rDel ? (lDel >= rDel ? lDel : rDel) : (lDel ?? rDel)
        const lAt = l ? tourTimestamp(l) : ''
        const rAt = r ? tourTimestamp(r) : ''
        const latestTour = lAt >= rAt ? lAt : rAt

        if (delAt && (!latestTour || delAt > latestTour)) {
            if (delAt >= cutoff) deleted[id] = delAt
            continue
        }
        if (l && r) tours.push(mergeTour(l, r))
        else {
            const only = l ?? r
            if (only) tours.push(only)
        }
    }
    tours.sort((a, b) => b.createdAt.localeCompare(a.createdAt))

    let rider = local.rider
    if (remote.rider && (!rider || remote.rider.updatedAt > rider.updatedAt)) rider = remote.rider

    return {
        version: 1,
        tours,
        deleted,
        ...(rider ? { rider } : {}),
    }
}

/** `owner` is the account the local tours belong to; the server refuses them when somebody else is signed in. */
export async function syncWithServer(
    local: SyncPayload,
    token = '',
    owner = '',
    signal?: AbortSignal,
): Promise<SyncResult> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (token.trim()) headers.Authorization = `Bearer ${token.trim()}`
    if (owner) headers['X-Sync-Expect'] = owner
    let response: Response
    try {
        response = await fetch('/api/tours/sync', {
            method: 'POST',
            headers,
            redirect: 'manual',
            signal: signal ?? AbortSignal.timeout(60_000),
            body: JSON.stringify(local),
        })
    } catch (e) {
        if (signal?.aborted) throw e
        return { status: 'error', message: 'Sync-Server ist nicht erreichbar.', offline: true }
    }
    if (response.type === 'opaqueredirect') {
        location.href = '/brouter/login'
        return { status: 'auth-expired', message: 'Deine Anmeldung ist abgelaufen.' }
    }
    const user = response.headers?.get('X-Sync-User')?.trim() || undefined
    if (owner && user && user !== owner) return { status: 'other-user', user }
    if (response.status === 404 || response.status === 405) return { status: 'unavailable' }
    if (response.status === 401 || response.status === 403)
        return { status: 'unauthorized', message: 'Sync-Token fehlt oder ist ungültig.' }
    if (response.status === 413)
        return { status: 'error', message: 'Zu viele Tourdaten für den Sync-Server.', offline: false }
    if (!response.ok)
        return { status: 'error', message: `Sync-Fehler (HTTP ${response.status}).`, offline: response.status >= 500 }
    const json = await response.json().catch(() => null)
    const payload = parseSyncPayload(json)
    if (!payload) return { status: 'error', message: 'Ungültige Antwort vom Sync-Server.', offline: false }
    return { status: 'ok', payload, user }
}
