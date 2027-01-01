/**
 * Owns the sync lifecycle: token, status, when to sync, account transitions and what a server answer writes back
 * (tours, deletions, rider data). The tour list itself belongs to `useTours`.
 */
import { demoMode } from './lib/demo'
import { guestMode } from './lib/guest'
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import {
    accountKey,
    changeTours,
    loadRiderUpdatedAt,
    loadSettings,
    loadSyncToken,
    loadSyncUser,
    loadTourSnapshot,
    loadTours,
    saveRiderUpdatedAt,
    saveSettings,
    saveSyncToken,
    saveSyncUser,
    TourDatabaseBlockedError,
    type Settings,
    type Tour,
} from './lib/store'
import { mergeSync, syncWithServer, type SyncPayload } from './lib/sync'
import type { Notify } from './ui/bits'
import type { SyncStatusState } from './ui/SyncStatus'

const timeNow = () => new Date().toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' })

export interface AccountIdentity {
    owner: string
    account: string
}

export interface SyncDeps {
    settings: Settings
    setSettings: Dispatch<SetStateAction<Settings>>
    setTours: (tours: Tour[] | null, identity?: AccountIdentity) => void
    notify: Notify
}

export function useSync({ settings, setSettings, setTours, notify }: SyncDeps) {
    const settingsRef = useRef(settings)
    settingsRef.current = settings
    const [token, setTokenState] = useState(loadSyncToken)
    const tokenRef = useRef(token)
    tokenRef.current = token
    const [status, setStatus] = useState<SyncStatusState>({ mode: 'unknown', message: '', lastSync: null })
    const timer = useRef(0)
    const syncing = useRef(false)
    const loading = useRef<AccountIdentity | null>(null)
    /** something changed while a sync was running */
    const syncAgain = useRef(false)
    /** aborted on unmount, so that a late answer changes nothing */
    const lifetime = useRef(new AbortController())
    /** the account this tab has taken over; null while its tours are loading. Another tab may already be further. */
    const adopted = useRef<AccountIdentity | null>({ owner: settings.owner, account: accountKey(settings.owner) })

    /** FTP and weight as stored together with their time, because another tab may have written all of them. */
    const storedRider = useCallback(
        (owner = loadSyncUser()): SyncPayload['rider'] => {
            const updatedAt = loadRiderUpdatedAt(owner)
            if (!updatedAt) return undefined
            const { ftp, weight } = loadSettings(owner)
            if (loadSyncUser() !== owner) return undefined
            const shown = settingsRef.current
            if (shown.owner !== owner || shown.ftp !== ftp || shown.weight !== weight)
                setSettings(s => ({ ...s, owner, ftp, weight }))
            return { ftp, weight, updatedAt }
        },
        [setSettings],
    )

    const run = useCallback(
        async (overrideToken?: string): Promise<void> => {
            if (guestMode || demoMode) return
            if (syncing.current) {
                const expected = loading.current ?? adopted.current
                if (expected && expected.owner === loadSyncUser() && expected.account === accountKey()) {
                    syncAgain.current = true
                    return
                }
                // A request for another account must never delay local adoption. Invalidate
                // even transports that ignore abort, including their pending finally blocks.
                lifetime.current.abort()
                lifetime.current = new AbortController()
            }
            const { signal } = lifetime.current
            syncing.current = true
            syncAgain.current = false
            const accountChanged = () =>
                loadSyncUser() !== adopted.current?.owner || accountKey() !== adopted.current?.account
            const showCurrentAccount = async () => {
                // lock the old account's list immediately while the new account is loading
                adopted.current = null
                setTours(null)
                // also when the new account has no FTP and weight yet: then the defaults apply, not the old values
                const owner = loadSyncUser()
                const next = { owner, account: accountKey(owner) }
                setSettings(loadSettings(owner))
                setStatus(s => ({ ...s, lastSync: null, user: undefined }))
                loading.current = next
                const loaded = await loadTours(next.account)
                if (signal.aborted) return
                if (loadSyncUser() !== next.owner || accountKey() !== next.account) {
                    syncAgain.current = true
                    return
                }
                loading.current = null
                adopted.current = next
                setTours(loaded, next)
                storedRider(next.owner)
            }
            try {
                // another tab may have changed the account since the last sync; its tours need no server
                if (accountChanged()) {
                    await showCurrentAccount()
                    if (signal.aborted || accountChanged()) return
                }
                if (!navigator.onLine) {
                    setStatus(s =>
                        s.mode === 'unknown' || s.mode === 'unavailable'
                            ? s
                            : { ...s, mode: 'offline', message: 'Offline — Änderungen warten.' },
                    )
                    return
                }
                setStatus(s => (s.mode === 'unavailable' ? s : { ...s, mode: 'syncing' }))
                const owner = loadSyncUser()
                const account = accountKey(owner)
                const local = await loadTourSnapshot(account)
                if (signal.aborted) return
                if (accountChanged()) {
                    await showCurrentAccount()
                    syncAgain.current = true
                    return
                }
                const ownRider = storedRider(owner)
                const payload: SyncPayload = {
                    version: 1,
                    ...local,
                    ...(ownRider && { rider: ownRider }),
                }
                if (accountChanged()) {
                    await showCurrentAccount()
                    syncAgain.current = true
                    return
                }
                // Bind the original database before any follow-up request. Even if that upload
                // fails, a different session must never inherit the first user's local data.
                const res = await syncWithServer(payload, overrideToken ?? tokenRef.current, owner, signal, user => {
                    if (
                        signal.aborted ||
                        accountChanged() ||
                        (accountKey(user) !== account && localStorage.getItem('first-sync-user'))
                    )
                        return false
                    saveSyncUser(user)
                    if (loadSyncUser() !== user || accountKey() !== account) return false
                    adopted.current = { owner: user, account }
                    setSettings(loadSettings(user))
                    return true
                })
                if (signal.aborted) return
                // first of all: an answer to an account that another tab has left says nothing about the current one
                if (accountChanged()) {
                    await showCurrentAccount()
                    syncAgain.current = true
                    return
                }
                if (res.status === 'other-user') {
                    saveSyncUser(res.user)
                    notify(`Angemeldet als ${res.user}. Die Touren des anderen Kontos bleiben getrennt.`)
                    // not when the browser refused to store the account, that would never end
                    syncAgain.current ||= accountChanged()
                    await showCurrentAccount()
                    return
                }
                if (res.status === 'unavailable') {
                    setStatus({ mode: 'unavailable', message: '', lastSync: null })
                    return
                }
                if (res.status === 'unauthorized') {
                    setStatus(s => ({ ...s, mode: 'unauthorized', message: res.message }))
                    return
                }
                if (res.status === 'auth-expired') {
                    setStatus(s => ({ ...s, mode: 'error', message: res.message }))
                    return
                }
                if (res.status === 'error') {
                    setStatus(s => ({ ...s, mode: res.offline ? 'offline' : 'error', message: res.message }))
                    return
                }
                // Re-merge against latest local IDB in case user edited mid-flight, bound to this sync's account
                const user = owner || res.user || ''
                const commitAccount = owner ? account : accountKey(user)
                const conflicts = new Set<string>()
                const next = await changeTours((stored, deleted) => {
                    if (signal.aborted) return stored
                    const merged = mergeSync({ version: 1, tours: stored, deleted }, res.payload, Date.now(), conflicts)
                    for (const id of Object.keys(deleted)) if (!Object.hasOwn(merged.deleted, id)) delete deleted[id]
                    Object.assign(deleted, merged.deleted)
                    return merged.tours
                }, commitAccount)
                if (signal.aborted) return
                if (loadSyncUser() !== user || accountKey() !== commitAccount) {
                    await showCurrentAccount()
                    syncAgain.current = true
                    return
                }
                adopted.current = { owner: user, account: commitAccount }
                setTours(next, adopted.current)
                const { rider } = res.payload
                if (rider && rider.updatedAt > loadRiderUpdatedAt(user)) {
                    const next = { ...settingsRef.current, owner: user, ftp: rider.ftp, weight: rider.weight }
                    setSettings(next)
                    saveSettings(next)
                    saveRiderUpdatedAt(rider.updatedAt, user)
                }
                const message = [
                    res.message,
                    conflicts.size
                        ? 'Zusammenführung zu groß für Tour ' + Array.from(conflicts).slice(0, 3).join(', ')
                        : '',
                ]
                    .filter(Boolean)
                    .join(' ')
                setStatus({ mode: 'ok', message, lastSync: timeNow(), user: res.user })
            } catch (error) {
                if (signal.aborted) return
                const message =
                    error instanceof TourDatabaseBlockedError
                        ? error.message
                        : 'Der Speicher des Browsers ist voll oder gesperrt.'
                setStatus(s => ({ ...s, mode: 'error', message }))
            } finally {
                if (!signal.aborted) {
                    syncing.current = false
                    loading.current = null
                    if (syncAgain.current) run(overrideToken)
                }
            }
        },
        [notify, setSettings, setTours, storedRider],
    )

    /** Syncs shortly after the last local change. */
    const schedule = useCallback(() => {
        if (guestMode) return
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => run(), 1000)
    }, [run])

    /** FTP or weight were changed here, so they win over older values of other devices. */
    const riderChanged = () => {
        saveRiderUpdatedAt(new Date().toISOString(), settings.owner)
        schedule()
    }

    const setToken = (next: string) => {
        setTokenState(next)
        saveSyncToken(next)
    }

    useEffect(() => {
        const onOnline = () => run()
        const onVisible = () => {
            if (document.visibilityState === 'visible') run()
        }
        /** Only fires for changes of other tabs. */
        const onStorage = (e: StorageEvent) => {
            if (e.key === 'sync-user') run()
            if (e.key?.startsWith('rider-updated-at')) storedRider()
        }
        window.addEventListener('online', onOnline)
        window.addEventListener('storage', onStorage)
        document.addEventListener('visibilitychange', onVisible)
        return () => {
            lifetime.current.abort()
            syncing.current = false
            loading.current = null
            // StrictMode runs the effect again on the same refs
            lifetime.current = new AbortController()
            window.clearTimeout(timer.current)
            window.removeEventListener('online', onOnline)
            window.removeEventListener('storage', onStorage)
            document.removeEventListener('visibilitychange', onVisible)
        }
    }, [run, storedRider])

    return { status, token, setToken, run, schedule, riderChanged }
}
