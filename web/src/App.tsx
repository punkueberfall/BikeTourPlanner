import { demoMode } from './lib/demo'
import { guestMode } from './lib/guest'
import { GuestAdmin } from './ui/Guests'
import { BarChart3, Download, Map as MapIcon, Moon, Route as RouteIcon, Sun, SunMoon } from 'lucide-react'
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { km } from './lib/format'
import { rideType } from './lib/rideTypes'
import { onTilesDownloaded } from './lib/routing'
import { loadSettings, loadSyncUser, sameRoute, saveSettings, type Settings, type Tour } from './lib/store'
import Planner from './ui/Planner'
import RouteDetail from './ui/RouteDetail'
import SyncStatus from './ui/SyncStatus'
import Tours from './ui/Tours'
import { usePlanner } from './usePlanner'
import { useToasts } from './useToasts'
import { useTours } from './useTours'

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

/**
 * Composes the app: navigation, theme, installation and which page is shown. Planning belongs to `usePlanner`, tour
 * writes to `useTours`, synchronisation and accounts to `useSync`, notifications to `useToasts`.
 */
export default function App() {
    const hash = useHash()
    const planner = usePlanner()
    const [settings, setSettings] = useState(loadSettings)
    const dark = useDark(settings.theme)
    const [install, setInstall] = useState<InstallEvent | null>(null)
    const { needRefresh, updateServiceWorker } = useRegisterSW()
    const { toasts, notify, dismissToast } = useToasts()
    const { tours, sync, edit, add, remove, save, setPlaceNames } = useTours({ settings, setSettings, notify })

    const [demoLoaded, setDemoLoaded] = useState(false)
    useEffect(() => {
        if (!demoMode || demoLoaded || !tours?.length) return
        if (!planner.state.route && planner.state.strokes.length === 0) {
            planner.showTour(tours[0])
        }
        setDemoLoaded(true)
    }, [demoLoaded, planner, tours])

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
        if (settings.owner !== loadSyncUser()) return
        const next = { ...settings, ...patch }
        setSettings(next)
        saveSettings(next)
        if (patch.ftp !== undefined || patch.weight !== undefined) sync.riderChanged()
    }

    const savePlan = async () => {
        const result = await save(planner.state)
        if (!result) return
        planner.saved(result.tour)
        const text = result.forked
            ? 'Als neue Tour gespeichert, die alte ist schon gefahren.'
            : `„${result.tour.name}“ gespeichert.`
        notify(text, { label: 'Ansehen', run: () => (location.hash = `#/tour/${result.tour.id}`) })
    }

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
    if (!guestMode && !demoMode && hash === '#/gaeste') page = <GuestAdmin />
    else if (hash === '#/touren')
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
                key={`${plan.epoch}:${tour.id}`}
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
                onPlaceNames={placeNames => setPlaceNames(tour.id, placeNames)}
                notify={notify}
            />
        )
    else if (hash === '#/strecke')
        page = plan.route ? (
            <RouteDetail
                key={plan.epoch}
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
        ) : (
            <main className="page wrap" aria-live="polite">
                <h1>Streckenprofil</h1>
                <p>
                    {plan.routing ? 'Strecke wird berechnet …' : plan.error || 'Im Planer ist keine Strecke geöffnet.'}
                </p>
                <a className="button primary" href="#/">
                    Zum Planer
                </a>
            </main>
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
                    <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width="32" height="32" />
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
                    {demoMode ? (
                        <button
                            className="button"
                            onClick={() => document.querySelector<HTMLDialogElement>('#demo-info')?.showModal()}
                        >
                            Demo
                        </button>
                    ) : guestMode ? (
                        <button
                            className="button"
                            onClick={() => document.querySelector<HTMLDialogElement>('#guest-info')?.showModal()}
                        >
                            Gast
                        </button>
                    ) : (
                        <SyncStatus status={sync.status} token={sync.token} onToken={sync.setToken} onSync={sync.run} />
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
            {/* the planner stays mounted: rebuilding the map on every visit would be slow. Only another account gets a
                new one, without the search, start and map section of the previous account. */}
            <div className="planner-keep" hidden={!planning}>
                <Planner
                    key={plan.epoch}
                    planner={planner}
                    settings={settings}
                    onSettings={changeSettings}
                    dark={dark}
                    isSaved={isPlanSaved}
                    onSave={savePlan}
                    notify={notify}
                />
            </div>
            {page}
            {demoMode && (
                <dialog id="demo-info" className="dialog">
                    <h2>Statische Demo</h2>
                    <p>
                        Diese Vorschau läuft ohne BRouter-Server direkt im Browser — mit drei steirischen
                        Beispiel-Touren (Höhenpanorama, FTP-Zeiten, Belag, GPX-Export &amp; Statistik).
                    </p>
                    <p>
                        Für echtes weltweites Straßen- und Gravel-Routing einfach selbst hosten (Windows oder
                        Docker-NAS):
                    </p>
                    <div className="dialog-actions">
                        <a
                            className="button primary"
                            href="https://github.com/punkueberfall/BikeTourPlanner"
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            Auf GitHub ansehen
                        </a>
                        <button
                            className="button"
                            onClick={() => document.querySelector<HTMLDialogElement>('#demo-info')?.close()}
                        >
                            Schließen
                        </button>
                    </div>
                </dialog>
            )}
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
