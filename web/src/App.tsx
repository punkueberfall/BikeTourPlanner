import { BarChart3, Download, Map as MapIcon, Moon, Route as RouteIcon, Sun, SunMoon } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { km } from './lib/format'
import { rideType } from './lib/rideTypes'
import { serverReady } from './lib/routing'
import { deleteTour, loadSettings, loadTours, newId, putTours, saveSettings, type Settings, type Tour } from './lib/store'
import type { Notify } from './ui/bits'
import Planner from './ui/Planner'
import RouteDetail from './ui/RouteDetail'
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

export default function App() {
    const hash = useHash()
    const planner = usePlanner()
    const [settings, setSettings] = useState(loadSettings)
    const dark = useDark(settings.theme)
    const [tours, setTours] = useState<Tour[] | null>(null)
    const [toast, setToast] = useState<{ text: string; action?: { label: string; run: () => void } } | null>(null)
    const [install, setInstall] = useState<InstallEvent | null>(null)
    const hideToast = useRef(0)
    const { needRefresh, updateServiceWorker } = useRegisterSW()

    const notify = useCallback<Notify>((text, action) => {
        window.clearTimeout(hideToast.current)
        setToast({ text, action })
        hideToast.current = window.setTimeout(() => setToast(null), 7000)
    }, [])

    useEffect(() => {
        loadTours().then(setTours, () => {
            setTours([])
            notify('Deine Touren lassen sich nicht lesen. Im privaten Modus sperrt der Browser den Speicher.')
        })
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
    }

    /** Writes first and shows the change only once it is stored. */
    const store = async (changed: Tour[]): Promise<boolean> => {
        try {
            await putTours(changed)
            setTours(await loadTours())
            // ask the browser not to evict the tours when storage runs low
            navigator.storage?.persist?.()
            return true
        } catch {
            notify('Speichern hat nicht geklappt. Der Speicher des Browsers ist voll oder gesperrt.')
            return false
        }
    }

    const remove = async (tour: Tour) => {
        try {
            await deleteTour(tour.id)
            setTours(await loadTours())
            notify(`„${tour.name}“ gelöscht.`, { label: 'Rückgängig', run: () => store([tour]) })
        } catch {
            notify('Löschen hat nicht geklappt.')
        }
    }

    const savePlan = async () => {
        const { route, tourId, name, typeId, strokes, fidelity, ways } = planner.state
        if (!route) return
        const existing = tours?.find(t => t.id === tourId)
        // a ridden tour is history: a changed route becomes a new tour, so the statistics stay true
        const replace = existing && (!existing.rides.length || existing.route === route)
        const tour: Tour = {
            id: replace ? existing.id : newId(),
            createdAt: replace ? existing.createdAt : new Date().toISOString(),
            rides: replace ? existing.rides : [],
            name: name.trim() || `${rideType(typeId).name} ${km(route.distance)}`,
            typeId,
            strokes,
            fidelity,
            ways,
            route,
        }
        if (!(await store([tour]))) return
        planner.saved(tour)
        const text = existing && !replace ? 'Als neue Tour gespeichert, die alte ist schon gefahren.' : `„${tour.name}“ gespeichert.`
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
        existingPlanTour.route === plan.route &&
        existingPlanTour.name === plan.name &&
        existingPlanTour.typeId === plan.typeId &&
        (existingPlanTour.ways ?? (existingPlanTour.quiet ? 'quiet' : 'any')) === plan.ways
    const theme = THEMES[settings.theme]
    const current = hash.startsWith('#/tour/') ? '#/touren' : hash === '#/strecke' ? '#/' : hash

    let page = null
    if (hash === '#/touren')
        page = tours && <Tours tours={tours} onChange={store} onDelete={remove} onOpen={open} notify={notify} />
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
                onPlaceNames={placeNames => {
                    store([{ ...tour, route: { ...tour.route, placeNames } }])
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
                <Planner planner={planner} settings={settings} dark={dark} isSaved={isPlanSaved} onSave={savePlan} notify={notify} />
            </div>
            {page}
            <div className="toasts" role="status">
                {needRefresh[0] && (
                    <div className="toast">
                        <span>Eine neue Version ist da.</span>
                        <button onClick={() => updateServiceWorker(true)}>Neu laden</button>
                    </div>
                )}
                {toast && (
                    <div className="toast">
                        <span>{toast.text}</span>
                        {toast.action && (
                            <button
                                onClick={() => {
                                    toast.action!.run()
                                    setToast(null)
                                }}
                            >
                                {toast.action.label}
                            </button>
                        )}
                    </div>
                )}
            </div>
        </div>
    )
}
