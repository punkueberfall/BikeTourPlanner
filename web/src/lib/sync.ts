import { hashText, separatePlans } from './tourContract'
export { hashText } from './tourContract'
import { withTimeout } from './routing'
import { isDate, isSafeKey, isTour, tourLabel, type Tour } from './store'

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

/** `need`: tours the server lacks or has in another version */
type SyncAnswer = SyncPayload & { need?: string[] }

export type SyncResult =
    | { status: 'ok'; payload: SyncPayload; user?: string; message?: string }
    | { status: 'unavailable' }
    | { status: 'other-user'; user: string }
    | { status: 'auth-expired'; message: string }
    | { status: 'unauthorized'; message: string }
    | { status: 'error'; message: string; offline: boolean }

const TOMBSTONE_TTL_MS = 90 * 24 * 3600 * 1000
const MAX_TOURS = 5000
const MAX_DELETED = 10_000
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function parseSyncPayload(raw: unknown): SyncPayload | null {
    if (
        !isRecord(raw) ||
        raw.version !== 1 ||
        !Array.isArray(raw.tours) ||
        raw.tours.length > MAX_TOURS ||
        !raw.tours.every(isTour)
    )
        return null
    if (!isRecord(raw.deleted)) return null
    const deleted: Record<string, string> = Object.create(null)
    const entries = Object.entries(raw.deleted)
    if (entries.length > MAX_DELETED) return null
    for (const [k, v] of entries) {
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

/** The newer version wins, or the first one when both are equally old; rides and place names come from both. */
function mergeTour(first: Tour, second: Tour): Tour {
    const winner = tourTimestamp(second) > tourTimestamp(first) ? second : first
    const loser = winner === second ? first : second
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
    skipped?: string[]
}

/** Adds imported or restored tours without losing newer data; takes them off the list of deleted ones. */
export function addTours(stored: Tour[], incoming: Tour[], deleted: Record<string, string>, now: string) {
    const byId = new Map(stored.map(t => [t.id, t]))
    const count: AddedCount = { added: 0, merged: 0, same: 0 }
    for (const incomingTour of incoming) {
        const one = new Map([[incomingTour.id, incomingTour]])
        separatePlans(one, byId, isTour)
        const t = one.values().next().value
        if (!t) continue
        const old = byId.get(t.id)
        const deletedAt = Object.hasOwn(deleted, t.id) ? deleted[t.id] : undefined
        const timestamp = deletedAt === undefined ? NaN : Date.parse(deletedAt)
        const updatedAt =
            deletedAt && deletedAt >= now && Number.isFinite(timestamp) ? new Date(timestamp + 1).toISOString() : now
        const next = old ? mergeTour(old, t) : deletedAt ? { ...t, updatedAt } : t
        // Two legal histories or place caches can exceed a limit when combined.
        if (old && !isTour(next)) {
            ;(count.skipped ??= []).push(t.id)
            continue
        }
        if (!old) count.added++
        else if (JSON.stringify(next) === JSON.stringify(old)) count.same++
        else count.merged++
        byId.set(t.id, next)
        delete deleted[t.id]
    }
    return { tours: [...byId.values()], count }
}

/** Deterministic offline-first merge: per-tour LWW with ride-date & placeName union plus tombstones. */
export function mergeSync(
    local: SyncPayload,
    remote: SyncPayload,
    nowMs = Date.now(),
    conflicts = new Set<string>(),
): SyncPayload {
    const localMap = new Map(local.tours.map(t => [t.id, t]))
    const remoteMap = new Map(remote.tours.map(t => [t.id, t]))
    separatePlans(localMap, remoteMap, isTour, local.deleted, remote.deleted)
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
        const lDel = Object.hasOwn(local.deleted, id) ? local.deleted[id] : undefined
        const rDel = Object.hasOwn(remote.deleted, id) ? remote.deleted[id] : undefined
        const delAt = lDel && rDel ? (lDel >= rDel ? lDel : rDel) : (lDel ?? rDel)
        const lAt = l ? tourTimestamp(l) : ''
        const rAt = r ? tourTimestamp(r) : ''
        const latestTour = lAt >= rAt ? lAt : rAt

        // A legacy local record that the server cannot accept stays available for repair.
        if (l && (r || delAt) && !isTour(l)) {
            tours.push(l)
            continue
        }
        if (delAt && (!latestTour || delAt > latestTour)) {
            if (delAt >= cutoff) deleted[id] = delAt
            continue
        }
        if (l && r) {
            const merged = mergeTour(r, l)
            if (isTour(merged)) tours.push(merged)
            else {
                // Keep both devices' original versions until the conflict is resolved.
                conflicts.add(id)
                tours.push(l)
            }
        } else {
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

/** One request stays well below the 20 MB that nginx and the server accept. */
const MAX_UPLOAD_CHARS = 5_000_000

/**
 * Sends hashes first and then only the tours the server lacks; returns the merged state of both sides.
 * `owner` is the account the local tours belong to; the server refuses them when somebody else is signed in.
 */
export async function syncWithServer(
    local: SyncPayload,
    token = '',
    owner = '',
    signal?: AbortSignal,
    identify?: (user: string) => boolean,
): Promise<SyncResult> {
    const skipped: Tour[] = []
    const tours: Tour[] = []
    for (const tour of local.tours) {
        if (isTour(tour)) tours.push(tour)
        else skipped.push(tour)
    }
    const blockedIds = new Set(skipped.map(tour => tour.id))
    const invalidNotes: string[] = []
    const deleted: Record<string, string> = Object.create(null)
    for (const [id, at] of Object.entries(local.deleted)) {
        if (!isSafeKey(id) || !isDate(at)) invalidNotes.push(tourLabel({ id }))
        else if (!blockedIds.has(id)) deleted[id] = at
    }
    const conflicts = new Set<string>()
    let mine = { ...local, tours, deleted }
    let upload: Tour[] = []
    let expected = owner
    const sent = new Set<string>()
    for (;;) {
        const known = Object.fromEntries(mine.tours.map(t => [t.id, hashText(JSON.stringify(t))]))
        const result = await post({ ...mine, tours: upload, known }, token, expected, signal)
        if (result.status !== 'ok') return result
        if (!expected && result.user && identify && !identify(result.user))
            return { status: 'error', message: 'Sync-Konto konnte nicht übernommen werden.', offline: false }
        if (result.user) expected = result.user
        const { need, ...theirs } = result.payload
        const stored = new Map(theirs.tours.map(t => [t.id, JSON.stringify(t)]))
        mine = mergeSync(mine, theirs, Date.now(), conflicts)
        upload = []
        let size = 0
        for (const t of mine.tours) {
            // a server from before the hashes names nothing, but answers with everything it has
            if (
                conflicts.has(t.id) ||
                blockedIds.has(t.id) ||
                sent.has(t.id) ||
                (need && Object.hasOwn(known, t.id) && !need.includes(t.id))
            )
                continue
            const text = JSON.stringify(t)
            if (text === stored.get(t.id)) continue
            size += text.length
            if (upload.length && size > MAX_UPLOAD_CHARS) break
            upload.push(t)
            sent.add(t.id)
        }
        if (!upload.length) {
            const labels = [
                ...skipped.map((tour, i) => tourLabel(tour) || `Tour ${i + 1}`),
                ...invalidNotes,
                ...conflicts,
            ]
            if (!labels.length) return { ...result, payload: mine }
            const unsynced =
                labels.slice(0, 3).join(', ') + (labels.length > 3 ? ` und ${labels.length - 3} weitere` : '')
            return {
                ...result,
                payload: mine,
                message: `Ungültige oder zu große Tourdaten beim Sync übersprungen: ${unsynced}.`,
            }
        }
    }
}

async function post(
    body: SyncPayload & { known: Record<string, string> },
    token: string,
    owner: string,
    signal?: AbortSignal,
): Promise<Exclude<SyncResult, { status: 'ok' }> | { status: 'ok'; payload: SyncAnswer; user?: string }> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (token.trim()) headers.Authorization = `Bearer ${token.trim()}`
    if (owner) headers['X-Sync-Expect'] = owner
    let response: Response
    try {
        response = await fetch('/api/tours/sync', {
            method: 'POST',
            headers,
            redirect: 'manual',
            signal: withTimeout(60_000, signal),
            body: JSON.stringify(body),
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
    if (owner && !user && (response.ok || response.status === 409))
        return { status: 'error', message: 'Sync-Konto konnte nicht bestätigt werden.', offline: false }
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
    const need: unknown = json.need
    return { status: 'ok', payload: Array.isArray(need) ? { ...payload, need } : payload, user }
}
