/**
 * Owns the list of saved tours bound to its account identity: the first load and every write the user causes. Each
 * write checks that the displayed list still matches the current account before starting its transaction, is stored
 * before it is shown, and is then synced (see `useSync`).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { km } from './lib/format'
import { rideType } from './lib/rideTypes'
import {
    accountKey,
    changeTours,
    editTour,
    loadDeletedTours,
    loadSyncUser,
    loadTours,
    newId,
    saveMergedDeletions,
    savePlanned,
    type Tour,
} from './lib/store'
import { addTours, type AddedCount } from './lib/sync'
import type { PlannerState } from './usePlanner'
import { useSync, type AccountIdentity, type SyncDeps } from './useSync'

// Only the first sign-in inherits the anonymous database. Logging out is not that transition.
function owns(target: AccountIdentity, owner = loadSyncUser(), account = accountKey()) {
    return target.account === account && (target.owner === owner || (!target.owner && !account && !!owner))
}

interface AccountTours extends AccountIdentity {
    list: Tour[]
}

export function useTours({ settings, setSettings, notify }: Omit<SyncDeps, 'setTours'>) {
    const [state, setState] = useState<AccountTours | null>(null)
    const stateRef = useRef<AccountTours | null>(null)
    stateRef.current = state

    const setAccountTours = useCallback((next: Tour[] | null, identity?: AccountIdentity) => {
        const value: AccountTours | null =
            next === null ? null : { ...(identity ?? { owner: loadSyncUser(), account: accountKey() }), list: next }
        stateRef.current = value
        setState(value)
    }, [])

    const sync = useSync({ settings, setSettings, setTours: setAccountTours, notify })
    const { run: runSync, schedule: scheduleSync } = sync

    useEffect(() => {
        let active = true
        const load = () => {
            const owner = loadSyncUser()
            const account = accountKey(owner)
            loadTours(account).then(
                loaded => {
                    if (!active) return
                    if (loadSyncUser() !== owner || accountKey() !== account) {
                        load()
                        return
                    }
                    setAccountTours(loaded, { owner, account })
                    runSync()
                },
                () => {
                    if (!active) return
                    if (loadSyncUser() !== owner || accountKey() !== account) {
                        load()
                        return
                    }
                    setAccountTours([], { owner, account })
                    notify('Deine Touren lassen sich nicht lesen. Im privaten Modus sperrt der Browser den Speicher.')
                },
            )
        }
        load()
        return () => {
            active = false
        }
    }, [notify, runSync, setAccountTours])

    const mounted = useRef(true)
    useEffect(() => {
        mounted.current = true
        return () => {
            mounted.current = false
        }
    }, [])

    const currentOwner = loadSyncUser()
    const currentAccount = accountKey()
    const tours = state && state.owner === currentOwner && state.account === currentAccount ? state.list : null

    /**
     * The account for a write, or null when it must not happen: the shown list is stale, which also loads the current
     * one, or the caller comes from a render that showed another account.
     */
    const captureTarget = (): AccountIdentity | null => {
        const shown = stateRef.current
        const owner = loadSyncUser()
        const account = accountKey(owner)
        if (!mounted.current) return null
        if (!shown || !owns(shown, owner, account)) {
            if (shown) {
                // a new object renders again, which hides the stale list even while a sync is still running
                setAccountTours(shown.list, { owner: shown.owner, account: shown.account })
                runSync()
            }
            return null
        }
        // `state` is the one of the render this callback belongs to. The owner may differ: the first sign-in keeps
        // the database, and with it the account key.
        return state && owns(state, owner, account) ? { owner, account } : null
    }

    /**
     * Writes first and shows the change only once it is stored. `captureTarget` has refused stale callers; a write
     * that finishes after unmounting or after the account changed is still completed for its own account, answers
     * false, and leaves the screen alone.
     */
    const change = async (
        target: AccountIdentity,
        work: (stored: Tour[]) => Tour[],
        failed = 'Speichern hat nicht geklappt. Der Speicher des Browsers ist voll oder gesperrt.',
        /** what must only be written if the tours were */
        committed?: (written: Tour[]) => Tour[] | Promise<Tour[]>,
    ): Promise<boolean> => {
        try {
            const written = await changeTours(work, target.account)
            const next = committed ? await committed(written) : written
            // ask the browser not to evict the tours when storage runs low
            navigator.storage?.persist?.()
            const owner = loadSyncUser()
            if (!mounted.current || !owns(target, owner)) return false
            setAccountTours(next, { owner, account: target.account })
            scheduleSync()
            return true
        } catch {
            if (mounted.current && owns(target)) notify(failed)
            return false
        }
    }

    const edit = async (id: string, patch: (tour: Tour) => Tour): Promise<boolean> => {
        const target = captureTarget()
        if (!target) return false
        let found = false
        const stored = await change(target, all =>
            all.map(t => {
                if (t.id !== id) return t
                found = true
                return editTour(t, patch(t))
            }),
        )
        if (stored && !found) notify('Diese Tour gibt es nicht mehr.')
        return stored && found
    }

    const add = async (incoming: Tour[]): Promise<AddedCount | null> => {
        const target = captureTarget()
        if (!target) return null
        let count: AddedCount | null = null
        let commitDeletions = () => {}
        const stored = await change(
            target,
            all => {
                const before = loadDeletedTours(target.account)
                const nextDeleted = { ...before }
                const result = addTours(all, incoming, nextDeleted, new Date().toISOString())
                count = result.count
                commitDeletions = () => saveMergedDeletions(before, nextDeleted, target.account)
                return result.tours
            },
            undefined,
            written => {
                commitDeletions()
                return written
            },
        )
        return stored ? count : null
    }

    const remove = async ({ id, name }: Tour) => {
        const target = captureTarget()
        if (!target) return
        let removed: Tour[] = []
        let before: Record<string, string> = {}
        let deletedAt = ''
        let confirmed = false
        const stored = await change(
            target,
            all => {
                removed = all.filter(t => t.id === id)
                before = loadDeletedTours(target.account)
                deletedAt = new Date().toISOString()
                return all.filter(t => t.id !== id)
            },
            'Löschen hat nicht geklappt.',
            // The first transaction has committed. Recheck under the same store's
            // write lock so a restore that won the gap cannot be marked deleted.
            () =>
                changeTours(current => {
                    if (
                        removed.length &&
                        !current.some(t => t.id === id) &&
                        loadDeletedTours(target.account)[id] === before[id]
                    ) {
                        saveMergedDeletions(before, { ...before, [id]: deletedAt }, target.account)
                        confirmed = true
                    }
                    return current
                }, target.account),
        )
        if (!stored || !confirmed) return
        const undo = () => {
            // the toast may outlive the account the tour was deleted from
            if (owns(target)) add(removed)
            else notify('Das Konto wurde gewechselt, die Tour wurde nicht wiederhergestellt.')
        }
        notify(`„${name}“ gelöscht.`, { label: 'Rückgängig', run: undo })
    }

    /** Stores the current plan as a tour; null when there is no route or it could not be written. */
    const save = async (plan: PlannerState) => {
        const { route, tourId, name, typeId, strokes, fidelity, ways } = plan
        if (!route) return null
        const target = captureTarget()
        // the plan may still be the one of the previous account
        if (!target || !owns({ owner: plan.owner, account: target.account }, target.owner, target.account)) return null
        const now = new Date().toISOString()
        const tour: Tour = {
            id: newId(),
            createdAt: now,
            updatedAt: now,
            rides: [],
            name: name.trim() || `${rideType(typeId).name} ${km(route.distance)}`,
            typeId,
            strokes,
            fidelity,
            ways,
            route,
        }
        let result = { tour, forked: false }
        const stored = await change(target, all => {
            const next = savePlanned(all, tourId, tour)
            result = next
            return next.tours
        })
        return stored ? result : null
    }

    /** Not an edit: a tour that was only looked at must not win over a real change elsewhere. */
    const setPlaceNames = (id: string, placeNames: Record<string, string>) => {
        const target = captureTarget()
        if (!target) return Promise.resolve(false)
        return change(target, all => all.map(t => (t.id === id ? { ...t, route: { ...t.route, placeNames } } : t)))
    }

    return { tours, sync, edit, add, remove, save, setPlaceNames }
}
