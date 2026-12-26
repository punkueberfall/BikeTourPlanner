import { BarChart3, Download, Map as MapIcon, Moon, Route as RouteIcon, Sun, SunMoon } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { km } from './lib/format'
import { rideType } from './lib/rideTypes'
import { onTilesDownloaded, serverReady, type Route } from './lib/routing'
import {
    changeTours,
    editTour,
    loadDeletedTours,
    loadRiderUpdatedAt,
    loadSettings,
    loadSyncToken,
    loadSyncUser,
    loadTours,
    newId,
    saveDeletedTours,
    saveRiderUpdatedAt,
    saveSettings,
    saveSyncToken,
    saveSyncUser,
    type Settings,
    type Tour,
} from './lib/store'
import { addTours, mergeSync, syncWithServer, type AddedCount, type SyncPayload } from './lib/sync'
import type { Notify } from './ui/bits'
import Planner from './ui/Planner'
import RouteDetail from './ui/RouteDetail'
import SyncStatus, { type SyncStatusState } from './ui/SyncStatus'
import Tours from './ui/Tours'
import { usePlanner } from './usePlanner'

const Analytics = lazy(() => import('./ui/Analytics'))

const PAGES = [
    { hash: '#/', name: 'Planen', icon: MapIcon },
    { hash: '#/touren', name: 'Touren', icon: RouteIcon },
    { hash: '#/statistik', name: 'Statistik', icon: BarChart3 },
]
const THEMES = {
    auto: { next: 'light', name: 'wie das System', icon: SunMoon },
    light: { next: 'dark', name: 'hell', icon: Sun },
    dark: { next: 'auto', name: 'dunkel', icon: Moon },
} as const

interface InstallEvent extends Event {
    prompt: () => Promise<unknown>
}

function useHash(): string {
    const [hash, setHash] = useState(location.hash || '#/')
    useEffect(() => {
        const update = () => {
            setHash(location.hash || '#/')
            window.scrollTo(0, 0)
        }
        window.addEventListener('hashchange', update)
        return () => window.removeEventListener('hashchange', update)
    }, [])
    return hash
}

const darkQuery = matchMedia('(prefers-color-scheme: dark)')
const watchDark = (changed: () => void) => {
    darkQuery.addEventListener('change', changed)
    return () => darkQuery.removeEventListener('change', changed)
}

function useDark(theme: Settings['theme']): boolean {
    const system = useSyncExternalStore(watchDark, () => darkQuery.matches)
    useEffect(() => {
        if (theme === 'auto') delete document.documentElement.dataset.theme
        else document.documentElement.dataset.theme = theme
    }, [theme])
    return theme === 'auto' ? system : theme === 'dark'
}

const timeNow = () => new Date().toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' })

interface ToastItem {
    id: number
    text: string
    action?: { label: string; run: () => void }
}

function sameRoute(a: Route, b: Route): boolean {
    if (a === b) return true
    if (
        Math.round(a.distance) !== Math.round(b.distance) ||
        Math.round(a.ascend) !== Math.round(b.ascend) ||
        a.coords.length !== b.coords.length
    )
        return false
    const a0 = a.coords[0]
    const b0 = b.coords[0]
    const a1 = a.coords[a.coords.length - 1]
    const b1 = b.coords[b.coords.length - 1]
    return (
        Math.abs(a0[0] - b0[0]) < 1e-5 &&
        Math.abs(a0[1] - b0[1]) < 1e-5 &&
        Math.abs(a1[0] - b1[0]) < 1e-5 &&
        Math.abs(a1[1] - b1[1]) < 1e-5
    )
}

export default function App() {
    const hash = useHash()
    const planner = usePlanner()
    const [settings, setSettings] = useState(loadSettings)
    const settingsRef = useRef(settings)
    settingsRef.current = settings
    const dark = useDark(settings.theme)
    const [tours, setTours] = useState<Tour[] | null>(null)
    const [toasts, setToasts] = useState<ToastItem[]>([])
    const toastSeq = useRef(0)
    const toastTimers = useRef<Map<number, number>>(new Map())
    const [install, setInstall] = useState<InstallEvent | null>(null)
    const [syncToken, setSyncToken] = useState(loadSyncToken)
    const syncTokenRef = useRef(syncToken)
    syncTokenRef.current = syncToken
    const [syncStatus, setSyncStatus] = useState<SyncStatusState>({ mode: 'unknown', message: '', lastSync: null })
    const syncTimer = useRef(0)
    const syncing = useRef(false)
    const { needRefresh, updateServiceWorker } = useRegisterSW()

    const dismissToast = useCallback((id: number) => {
        const timer = toastTimers.current.get(id)
        if (timer !== undefined) {
            window.clearTimeout(timer)
            toastTimers.current.delete(id)
        }
        setToasts(list => list.filter(t => t.id !== id))
    }, [])

    const notify = useCallback<Notify>(
        (text, action) => {
            const id = ++toastSeq.current
            setToasts(prev => {
                // Never evict an active Undo/action toast when a background info toast arrives
                const next = [...prev, { id, text, action }]
                if (next.length <= 3) return next
                const dropIdx = next.findIndex(t => !t.action)
                const evict = next[Math.max(dropIdx, 0)]
                const oldTimer = toastTimers.current.get(evict.id)
                if (oldTimer !== undefined) {
                    window.clearTimeout(oldTimer)
                    toastTimers.current.delete(evict.id)
                }
                return next.filter(t => t.id !== evict.id)
            })
            const ttl = action ? 9000 : 6500
            toastTimers.current.set(
                id,
                window.setTimeout(() => dismissToast(id), ttl),
            )
        },
        [dismissToast],
    )

    useEffect(
        () => () => {
            for (const timer of toastTimers.current.values()) window.clearTimeout(timer)
            toastTimers.current.clear()
        },
        [],
    )

    const runSync = useCallback(
        async (overrideToken?: string): Promise<void> => {
            if (syncing.current) return
            if (!navigator.onLine) {
                setSyncStatus(s =>
                    s.mode === 'unknown' || s.mode === 'unavailable'
                        ? s
                        : { ...s, mode: 'offline', message: 'Offline — Änderungen warten.' },
                )
                return
            }
            syncing.current = true
            let again = false
            setSyncStatus(s => (s.mode === 'unavailable' ? s : { ...s, mode: 'syncing' }))
            try {
                const owner = loadSyncUser()
                const localTours = await loadTours()
                const localDeleted = loadDeletedTours()
                const riderUpdatedAt = loadRiderUpdatedAt()
                const cur = settingsRef.current
                const payload: SyncPayload = {
                    version: 1,
                    tours: localTours,
                    deleted: localDeleted,
                    ...(riderUpdatedAt
                        ? { rider: { ftp: cur.ftp, weight: cur.weight, updatedAt: riderUpdatedAt } }
                        : {}),
                }
                const res = await syncWithServer(payload, overrideToken ?? syncTokenRef.current, owner)
                // another tab may have noticed the change of account first
                if (res.status === 'other-user' || loadSyncUser() !== owner) {
                    if (res.status === 'other-user') {
                        saveSyncUser(res.user)
                        notify(`Angemeldet als ${res.user}. Die Touren des anderen Kontos bleiben getrennt.`)
                    }
                    // FTP and weight in the settings are those of the previous account
                    saveRiderUpdatedAt('')
                    setTours(await loadTours())
                    again = loadSyncUser() !== owner
                    return
                }
                if (res.status === 'unavailable') {
                    setSyncStatus({ mode: 'unavailable', message: '', lastSync: null })
                    return
                }
                if (res.status === 'unauthorized') {
                    setSyncStatus(s => ({ ...s, mode: 'unauthorized', message: res.message }))
                    return
                }
                if (res.status === 'auth-expired') {
                    setSyncStatus(s => ({ ...s, mode: 'error', message: res.message }))
                    return
                }
                if (res.status === 'error') {
                    setSyncStatus(s => ({ ...s, mode: res.offline ? 'offline' : 'error', message: res.message }))
                    return
                }
                if (res.user && !owner) saveSyncUser(res.user)
                // Re-merge against latest local IDB in case user edited mid-flight
                setTours(
                    await changeTours(stored => {
                        const merged = mergeSync(
                            { version: 1, tours: stored, deleted: loadDeletedTours() },
                            res.payload,
                        )
                        saveDeletedTours(merged.deleted)
                        return merged.tours
                    }),
                )
                const { rider } = res.payload
                if (rider && rider.updatedAt > loadRiderUpdatedAt()) {
                    const next = { ...settingsRef.current, ftp: rider.ftp, weight: rider.weight }
                    setSettings(next)
                    saveSettings(next)
                    saveRiderUpdatedAt(rider.updatedAt)
                }
                setSyncStatus({ mode: 'ok', message: '', lastSync: timeNow(), user: res.user })
            } finally {
                syncing.current = false
                if (again) runSync(overrideToken)
            }
        },
        [notify],
    )

    const scheduleSync = useCallback(() => {
        window.clearTimeout(syncTimer.current)
        syncTimer.current = window.setTimeout(() => runSync(), 1000)
    }, [runSync])

    useEffect(() => {
        loadTours().then(
            loaded => {
                setTours(loaded)
                runSync()
            },
            () => {
                setTours([])
                notify('Deine Touren lassen sich nicht lesen. Im privaten Modus sperrt der Browser den Speicher.')
            },
        )
    }, [notify, runSync])

    useEffect(() => {
        const onOnline = () => runSync()
        const onVisible = () => {
            if (document.visibilityState === 'visible') runSync()
        }
        window.addEventListener('online', onOnline)
        document.addEventListener('visibilitychange', onVisible)
        return () => {
            window.clearTimeout(syncTimer.current)
            window.removeEventListener('online', onOnline)
            document.removeEventListener('visibilitychange', onVisible)
        }
    }, [runSync])

    useEffect(() => {
        return onTilesDownloaded(tiles =>
            notify(
                tiles.length === 1
                    ? `Neue Kartenkachel geladen (${tiles[0]}).`
                    : `${tiles.length} neue Kartenkacheln geladen (${tiles.join(', ')}).`,
            ),
        )
    }, [notify])

    useEffect(() => {
        const keep = (e: Event) => {
            e.preventDefault()
            setInstall(e as InstallEvent)
        }
        window.addEventListener('beforeinstallprompt', keep)
        return () => window.removeEventListener('beforeinstallprompt', keep)
    }, [])

    const changeSettings = (patch: Partial<Settings>) => {
        const next = { ...settings, ...patch }
        setSettings(next)
        saveSettings(next)
        if (patch.ftp !== undefined || patch.weight !== undefined) {
            saveRiderUpdatedAt(new Date().toISOString())
            scheduleSync()
        }
    }

    /** Writes first and shows the change only once it is stored. */
    const change = async (
        work: (stored: Tour[]) => Tour[],
        failed = 'Speichern hat nicht geklappt. Der Speicher des Browsers ist voll oder gesperrt.',
    ): Promise<boolean> => {
        try {
            setTours(await changeTours(work))
            // ask the browser not to evict the tours when storage runs low
            navigator.storage?.persist?.()
            scheduleSync()
            return true
        } catch {
            notify(failed)
            return false
        }
    }

    const edit = async (id: string, patch: (tour: Tour) => Tour): Promise<boolean> => {
        let found = false
        const stored = await change(all =>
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
        let count: AddedCount | null = null
        const stored = await change(all => {
            const deleted = loadDeletedTours()
            const result = addTours(all, incoming, deleted, new Date().toISOString())
            saveDeletedTours(deleted)
            count = result.count
            return result.tours
        })
        return stored ? count : null
    }

    const remove = async ({ id, name }: Tour) => {
        let removed: Tour[] = []
        const stored = await change(all => {
            removed = all.filter(t => t.id === id)
            saveDeletedTours({ ...loadDeletedTours(), [id]: new Date().toISOString() })
            return all.filter(t => t.id !== id)
        }, 'Löschen hat nicht geklappt.')
        if (stored) notify(`„${name}“ gelöscht.`, { label: 'Rückgängig', run: () => add(removed) })
    }

    const savePlan = async () => {
        const { route, tourId, name, typeId, strokes, fidelity, ways } = planner.state
        if (!route) return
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
        let ridden = false
        const stored = await change(all => {
            const existing = all.find(t => t.id === tourId)
            // a ridden tour is history: a changed route becomes a new tour, so the statistics stay true
            ridden = !!existing?.rides.length && !sameRoute(existing.route, route)
            if (!existing || ridden) return [...all, tour]
            const { id, createdAt, rides, rideChanges } = existing
            Object.assign(tour, { id, createdAt, rides }, rideChanges && { rideChanges })
            return all.map(t => (t === existing ? tour : t))
        })
        if (!stored) return
        planner.saved(tour)
        const text = ridden ? 'Als neue Tour gespeichert, die alte ist schon gefahren.' : `„${tour.name}“ gespeichert.`
        notify(text, { label: 'Ansehen', run: () => (location.hash = `#/tour/${tour.id}`) })
    }

    // while the routing server is down, look for it so that planning continues by itself
    const { offline } = planner.state
    const retry = useRef(planner.retry)
    retry.current = planner.retry
    useEffect(() => {
        if (!offline) return
        const timer = window.setInterval(async () => {
            if (await serverReady()) retry.current()
        }, 5000)
        return () => window.clearInterval(timer)
    }, [offline])

    const planning = hash === '#/'
    const { undo, redo } = planner
    useEffect(() => {
        if (!planning) return
        const onKey = (e: KeyboardEvent) => {
            if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return
            if ((e.target as HTMLElement).closest('input:not([type=range]):not([type=radio])')) return
            e.preventDefault()
            if (e.shiftKey) redo()
            else undo()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [planning, undo, redo])

    const open = (tour: Tour) => {
        planner.showTour(tour)
        location.hash = '#/'
    }

    const tour = hash.startsWith('#/tour/') ? tours?.find(t => t.id === hash.slice(7)) : undefined
    const plan = planner.state
    const existingPlanTour = plan.tourId ? tours?.find(t => t.id === plan.tourId) : undefined
    const isPlanSaved =
        !!existingPlanTour &&
        !!plan.route &&
        sameRoute(existingPlanTour.route, plan.route) &&
        existingPlanTour.name === plan.name &&
        existingPlanTour.typeId === plan.typeId &&
        (existingPlanTour.ways ?? (existingPlanTour.quiet ? 'quiet' : 'any')) === plan.ways
    const theme = THEMES[settings.theme]
    const current = hash.startsWith('#/tour/') ? '#/touren' : hash === '#/strecke' ? '#/' : hash

    let page = null
    if (hash === '#/touren')
        page = tours && (
            <Tours tours={tours} onChange={edit} onImport={add} onDelete={remove} onOpen={open} notify={notify} />
        )
    else if (hash === '#/statistik')
        page = tours && (
            <Suspense>
                <Analytics tours={tours} settings={settings} />
            </Suspense>
        )
    else if (tour)
        page = (
            <RouteDetail
                key={tour.id}
                name={tour.name}
                typeId={tour.typeId}
                route={tour.route}
                back="#/touren"
                settings={settings}
                onSettings={changeSettings}
                onEdit={() => open(tour)}
                onReverse={() => {
                    planner.showTour(tour)
                    planner.reverse()
                    location.hash = '#/'
                    notify('Tour im Planer umgekehrt — Strecke wird neu berechnet.')
                }}
                onPlaceNames={placeNames => {
                    edit(tour.id, t => ({ ...t, route: { ...t.route, placeNames } }))
                }}
                notify={notify}
            />
        )
    else if (hash === '#/strecke' && plan.route)
        page = (
            <RouteDetail
                name={plan.name || `${rideType(plan.typeId).name} ${km(plan.route.distance)}`}
                typeId={plan.typeId}
                route={plan.route}
                back="#/"
                settings={settings}
                onSettings={changeSettings}
                onReverse={() => {
                    planner.reverse()
                    notify('Fahrtrichtung umgekehrt — Strecke wird neu berechnet.')
                }}
                onPlaceNames={planner.setPlaceNames}
                notify={notify}
            />
        )
    else if (!planning && tours)
        page = (
            <main className="page wrap">
                <h1>Diese Seite gibt es nicht</h1>
                <p>Die Tour wurde gelöscht oder der Link ist falsch.</p>
                <a className="button primary" href="#/">
                    Zum Planer
                </a>
            </main>
        )

    return (
        <div className={`app ${planning ? 'app-map' : ''}`}>
            <header className="top">
                <a className="brand" href="#/">
                    <img src="/favicon.svg" alt="" width="32" height="32" />
                    <span>BikeTourPlanner</span>
                </a>
                <nav aria-label="Hauptmenü">
                    {PAGES.map(p => (
                        <a key={p.hash} href={p.hash} aria-current={current === p.hash ? 'page' : undefined}>
                            <p.icon size={20} />
                            <span>{p.name}</span>
                        </a>
                    ))}
                </nav>
                <div className="top-end">
                    {install && (
                        <button
                            className="button"
                            onClick={() => {
                                install.prompt()
                                setInstall(null)
                            }}
                        >
                            <Download size={18} /> Installieren
                        </button>
                    )}
                    <SyncStatus
                        status={syncStatus}
                        token={syncToken}
                        onToken={t => {
                            setSyncToken(t)
                            saveSyncToken(t)
                        }}
                        onSync={runSync}
                    />
                    <button
                        className="icon"
                        onClick={() => changeSettings({ theme: theme.next })}
                        aria-label={`Darstellung: ${theme.name}. Umschalten`}
                        title={`Darstellung: ${theme.name}`}
                    >
                        <theme.icon size={20} />
                    </button>
                </div>
            </header>
            {/* the planner stays mounted: rebuilding the map on every visit would be slow */}
            <div className="planner-keep" hidden={!planning}>
                <Planner
                    planner={planner}
                    settings={settings}
                    dark={dark}
                    isSaved={isPlanSaved}
                    onSave={savePlan}
                    notify={notify}
                />
            </div>
            {page}
            <div className="toasts" role="status">
                {needRefresh[0] && (
                    <div className="toast">
                        <span>Eine neue Version ist da.</span>
                        <button onClick={() => updateServiceWorker(true)}>Neu laden</button>
                    </div>
                )}
                {toasts.map(toast => (
                    <div key={toast.id} className="toast">
                        <span>{toast.text}</span>
                        {toast.action && (
                            <button
                                onClick={() => {
                                    toast.action!.run()
                                    dismissToast(toast.id)
                                }}
                            >
                                {toast.action.label}
                            </button>
                        )}
                    </div>
                ))}
            </div>
        </div>
    )
}
