import {
    AlertTriangle,
    ArrowLeftRight,
    Check,
    ChevronDown,
    ChevronUp,
    Mountain,
    Redo2,
    RefreshCw,
    Repeat,
    Save,
    Share,
    Trash2,
    Undo2,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { duration, hm, km, percent, walkingLabel } from '../lib/format'
import { findApproaches, type ClimbApproach } from '../lib/approaches'
import { checkPassPoint, checkRouteClosures, NO_REPORT } from '../lib/closures'
import type { PlaceResult } from '../lib/places'
import { buildProfile, rideTimes } from '../lib/profile'
import { RIDE_TYPES, rideType, WAYS, waysDeviation, waysOf, type RideType, type WaysId } from '../lib/rideTypes'
import { RoutingError, type Point2 } from '../lib/routing'
import { isFreehand } from '../lib/sketch'
import { loadSyncToken, loadViewport, type Settings } from '../lib/store'
import { fits, suggest, type Range, type Search, type Shape, type Suggestion } from '../lib/suggest'
import { analyzeWind, fetchWind, formatHalfWind, type LiveWeather } from '../lib/weather'
import type { Planner as PlannerApi } from '../usePlanner'
import { ExportButtons, LookupsToggle, type Notify } from './bits'
import { Fidelity, PlaceSearch, PointList, Ridge, RIDGES, WaysNote } from './planner/Controls'
import { FindPanel } from './planner/FindPanel'
import RouteHero, { useAnalysis } from './RouteHero'
import { useMediaQuery } from './useMediaQuery'

const MapView = lazy(() => import('./MapView'))

const ANY_ASCEND: Range = [0, Infinity]
/** About 10 % either side of the usual length. */
const usualLength = ({ length: { initial, step } }: RideType): Range => {
    const slack = Math.max(step, Math.round((initial * 0.1) / step) * step)
    return [initial - slack, initial + slack]
}

const NO_ROUTES: never[] = []

interface Props {
    planner: PlannerApi
    settings: Settings
    onSettings: (patch: Partial<Settings>) => void
    dark: boolean
    isSaved: boolean
    onSave: () => void
    notify: Notify
}

export default function Planner({ planner, settings, onSettings, dark, isSaved, onSave, notify }: Props) {
    const { state } = planner
    const type = rideType(state.typeId)
    const [tab, setTab] = useState<'draw' | 'find'>('draw')
    /** phones only: the settings slide over the map */
    const [sheet, setSheet] = useState(false)
    const [position, setPosition] = useState<number | null>(null)
    const analysis = useAnalysis(state.route, state.typeId, settings)
    const mobile = useMediaQuery('(max-width: 799px)')

    const [start, setStart] = useState<Point2 | null>(null)
    const [shape, setShape] = useState<Shape>('loop')
    const [length, setLength] = useState(() => usualLength(type))
    const [ascend, setAscend] = useState(ANY_ASCEND)
    const [found, setFound] = useState<{ list: Suggestion[]; search: Search } | null>(null)
    const [selected, setSelected] = useState<number | null>(null)
    const [searching, setSearching] = useState(false)
    const [progress, setProgress] = useState<[number, number] | null>(null)
    const [searchError, setSearchError] = useState('')
    const [windOpt, setWindOpt] = useState(false)
    const [searchWind, setSearchWind] = useState<LiveWeather | null>(null)
    const [focus, setFocus] = useState<{ point: Point2; name: string; isPass?: boolean; seq: number } | null>(null)
    const [approaches, setApproaches] = useState<ClimbApproach[]>([])
    const [approachesLoading, setApproachesLoading] = useState(false)
    const subject = analysis?.profile ?? (focus?.isPass ? focus.point : null)
    const [checked, setChecked] = useState<{ subject: typeof subject; report: typeof NO_REPORT } | null>(null)
    const { warnings, unchecked } = settings.lookups && checked?.subject === subject ? checked.report : NO_REPORT
    const [slowRouting, setSlowRouting] = useState(false)
    const centre = useRef<Point2>(loadViewport()?.center ?? [15.4395, 47.0707])
    const search = useRef<AbortController>(undefined)
    const approachAbort = useRef<AbortController>(undefined)

    useEffect(() => setPosition(null), [state.route])

    // Check pass/road closures & summit snow for active route (or searched pass before drawing)
    useEffect(() => {
        const controller = new AbortController()
        if (!settings.lookups) {
            return
        }
        if (analysis) {
            const t = window.setTimeout(() => {
                checkRouteClosures(analysis.profile, loadSyncToken(), controller.signal).then(r => {
                    if (!controller.signal.aborted) setChecked({ subject, report: r })
                })
            }, 400)
            return () => {
                window.clearTimeout(t)
                controller.abort()
            }
        }
        if (focus?.isPass) {
            checkPassPoint(focus.point, loadSyncToken(), controller.signal).then(r => {
                if (!controller.signal.aborted) setChecked({ subject, report: r })
            })
            return () => controller.abort()
        }
        return () => controller.abort()
    }, [analysis, focus, settings.lookups, subject])
    useEffect(
        () => () => {
            search.current?.abort()
            approachAbort.current?.abort()
        },
        [],
    )

    // Escape closes the mobile settings sheet
    useEffect(() => {
        if (!sheet) return
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setSheet(false)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [sheet])

    // Show a reassuring status pill when routing takes >2.5s (e.g. downloading a new 5x5° .rd5 tile)
    useEffect(() => {
        if (!state.routing) {
            setSlowRouting(false)
            return
        }
        const id = window.setTimeout(() => setSlowRouting(true), 2500)
        return () => window.clearTimeout(id)
    }, [state.routing])

    const stopSearch = () => {
        search.current?.abort()
        setSearching(false)
        setProgress(null)
    }
    // a result must not replace what was drawn or opened in the meantime
    useEffect(stopSearch, [tab, state.strokes])

    const forget = () => {
        stopSearch()
        setFound(null)
        setSelected(null)
        setSearchError('')
    }

    const changeType = (id: string) => {
        const next = rideType(id).length
        // keep the wish when it is possible for the new type, otherwise start from its default
        if (length[0] < next.min || length[1] > next.max || rideType(id).length.max !== type.length.max) {
            setLength(usualLength(rideType(id)))
            setAscend(ANY_ASCEND)
        }
        forget()
        planner.setType(id)
    }

    const find = async () => {
        forget()
        const from = start ?? centre.current
        setStart(from)
        setSearching(true)
        const controller = new AbortController()
        search.current = controller
        let liveWind: LiveWeather | undefined
        if (windOpt) {
            try {
                liveWind = await fetchWind(from, controller.signal)
                setSearchWind(liveWind)
            } catch {
                if (controller.signal.aborted) return
                notify('Live-Wind nicht erreichbar — suche ohne Windoptimierung.')
            }
        } else {
            setSearchWind(null)
        }
        const wanted: Search = {
            start: from,
            typeId: state.typeId,
            shape,
            length,
            ascend,
            ways: state.ways,
            wind: liveWind,
        }
        try {
            const result = await suggest(wanted, controller.signal, (done, total) => setProgress([done, total]))
            if (controller.signal.aborted) return
            setFound({ list: result, search: wanted })
            if (result.length) choose(result, 0)
        } catch (e) {
            if (controller.signal.aborted) return
            setSearchError(e instanceof RoutingError ? e.message : 'Die Suche ist fehlgeschlagen.')
        }
        setSearching(false)
        setProgress(null)
    }

    const choose = (list: Suggestion[], index: number) => {
        setSelected(index)
        planner.showSuggestion(list[index].route)
    }

    const remove = (index: number) => {
        if (!state.strokes[index]) return
        const line = state.strokes[index].length > 1
        planner.removePoint(index)
        if (line) notify('Linie entfernt.', { label: 'Rückgängig', run: planner.undo })
    }

    const locate = () =>
        navigator.geolocation.getCurrentPosition(
            p => {
                forget()
                const pt: Point2 = [p.coords.longitude, p.coords.latitude]
                setStart(pt)
                setFocus(f => ({ point: pt, name: 'Mein Standort', seq: (f?.seq ?? 0) + 1 }))
            },
            () => notify('Dein Standort ist nicht verfügbar. Tippe den Start auf der Karte an.'),
        )

    const clearFocus = () => {
        approachAbort.current?.abort()
        setApproaches([])
        setApproachesLoading(false)
        setFocus(null)
    }

    const loadApproachesFor = async (point: Point2) => {
        approachAbort.current?.abort()
        const controller = new AbortController()
        approachAbort.current = controller
        setApproaches([])
        setApproachesLoading(true)
        try {
            const found = await findApproaches(point, state.typeId, state.ways, controller.signal)
            if (!controller.signal.aborted) {
                setApproaches(found)
                if (!found.length)
                    notify('Keine größeren Anstiegs-Auffahrten (≥ 50 Hm, ≥ 3 %) zu diesem Punkt gefunden.')
            }
        } catch {
            if (!controller.signal.aborted) notify('Auffahrten konnten gerade nicht geladen werden.')
        } finally {
            if (!controller.signal.aborted) setApproachesLoading(false)
        }
    }

    const getBias = useCallback(() => centre.current, [])
    const pickPlace = (place: PlaceResult) => {
        approachAbort.current?.abort()
        setApproaches([])
        setApproachesLoading(false)
        setFocus(f => ({ point: place.point, name: place.name, isPass: place.isPass, seq: (f?.seq ?? 0) + 1 }))
        if (place.isPass) loadApproachesFor(place.point)
        if (tab === 'find') {
            forget()
            setStart(place.point)
        }
        if (mobile) setSheet(false)
    }

    const applyApproach = (approach: ClimbApproach) => {
        setTab('draw')
        planner.addStroke([approach.start])
        planner.addStroke([approach.summit])
        clearFocus()
    }

    const suggestions = found?.list
    const wayDeviation = waysDeviation(state.ways, state.route?.facts)
    const missed = !!suggestions?.length && !fits(suggestions[0].route, found!.search)
    const freehand = isFreehand(state.strokes)
    const [first, last] = [state.strokes[0]?.[0], state.strokes.at(-1)?.[0]]
    const open = !freehand && state.strokes.length > 1 && (first[0] !== last![0] || first[1] !== last![1])
    const alternatives = useAlternatives(tab === 'find' ? suggestions : undefined)

    // Memoize suggestion durations & wind summaries so 60 fps elevation hovers do not recompute physics
    const suggestionMeta = useMemo(() => {
        const activeWind = found?.search.wind
        return (
            suggestions?.map(s => {
                const prof = buildProfile(s.route.coords, s.route.distance)
                const seconds = rideTimes(prof, settings, type.effort, type.crr, activeWind, s.route.walking).at(-1)!
                const windNote = activeWind
                    ? found?.search.shape === 'oneway'
                        ? formatHalfWind(
                              (analyzeWind(prof, activeWind).firstHalfHeadwindMs +
                                  analyzeWind(prof, activeWind).secondHalfHeadwindMs) /
                                  2,
                          )
                        : `Zurück: ${formatHalfWind(analyzeWind(prof, activeWind).secondHalfHeadwindMs)}`
                    : ''
                return { seconds, windNote }
            }) ?? []
        )
    }, [suggestions, found?.search.wind, found?.search.shape, settings.ftp, settings.weight, type.effort, type.crr])

    const mapClimbs = useMemo(
        () =>
            analysis?.climbs.map((c, i) => ({
                coords: analysis.profile.position.slice(c.from, c.to + 1),
                summit: analysis.profile.position[c.to],
                number: i + 1,
                active: position !== null && position >= c.from && position <= c.to,
            })) ?? [],
        [analysis, position],
    )

    return (
        <main className="planner">
            {sheet && <div className="sheet-scrim" aria-hidden="true" onClick={() => setSheet(false)} />}
            <aside
                className={`panel ${sheet ? 'open' : ''}`}
                style={{ '--sky': `light-dark(${type.sky[0]}, ${type.sky[1]})` } as React.CSSProperties}
            >
                <button className="sheet-bar" aria-expanded={sheet} onClick={() => setSheet(!sheet)}>
                    <span>
                        <b>{type.name}</b> {WAYS.find(w => w.id === state.ways)!.name}
                    </span>
                    {sheet ? <ChevronDown size={22} /> : <ChevronUp size={22} />}
                </button>
                <div className="panel-body">
                    <div className="panel-top">
                        <div className="tabs" role="group" aria-label="Art der Planung">
                            <button aria-pressed={tab === 'draw'} onClick={() => setTab('draw')}>
                                Selbst zeichnen
                            </button>
                            <button aria-pressed={tab === 'find'} onClick={() => setTab('find')}>
                                Strecke finden
                            </button>
                        </div>
                        <PlaceSearch bias={getBias} onPick={pickPlace} />
                    </div>
                    <fieldset className="types">
                        <legend>Was fährst du?</legend>
                        <div>
                            {RIDE_TYPES.map(t => (
                                <label
                                    key={t.id}
                                    style={{ '--sky': `light-dark(${t.sky[0]}, ${t.sky[1]})` } as React.CSSProperties}
                                >
                                    <input
                                        type="radio"
                                        name="type"
                                        checked={t.id === state.typeId}
                                        onChange={() => changeType(t.id)}
                                    />
                                    <span>
                                        <Ridge heights={RIDGES[t.id]} />
                                        {t.name}
                                    </span>
                                </label>
                            ))}
                        </div>
                        <p className="dim type-hint">{type.hint}.</p>
                    </fieldset>
                    <label className="ways">
                        <span className="field-label">Welche Wege?</span>
                        <span className="select-wrap">
                            <select
                                value={state.ways}
                                onChange={e => {
                                    forget()
                                    planner.setWays(e.target.value as WaysId)
                                }}
                            >
                                {WAYS.map(w => (
                                    <option key={w.id} value={w.id}>
                                        {w.name}
                                    </option>
                                ))}
                            </select>
                            <ChevronDown size={16} className="select-chevron" aria-hidden="true" />
                        </span>
                    </label>
                    {!wayDeviation && waysOf(state.ways).hint && (
                        <p className="dim ways-note">{waysOf(state.ways).hint}</p>
                    )}
                    {state.route?.facts && <WaysNote facts={state.route.facts} ways={state.ways} />}

                    {tab === 'draw' ? (
                        <section className="block">
                            {freehand && <Fidelity value={state.fidelity} onChange={planner.setFidelity} />}
                            {!!state.strokes.length && (
                                <p className="dim">
                                    {freehand
                                        ? 'Tippe auf einen Punkt oder das Ende einer Linie, um sie zu entfernen. Zieh die gelbe Route zum Anpassen.'
                                        : 'Punkt antippen zum Entfernen, ziehen zum Verschieben — oder gelbe Route ziehen für einen Zwischenpunkt.'}
                                </p>
                            )}
                            <PointList
                                strokes={state.strokes}
                                stops={state.route?.stops}
                                onRemove={remove}
                                onReorder={planner.reorderPoint}
                            />
                        </section>
                    ) : (
                        <FindPanel
                            type={type}
                            ways={state.ways}
                            start={start}
                            shape={shape}
                            length={length}
                            ascend={ascend}
                            windOpt={windOpt}
                            searchWind={searchWind}
                            searching={searching}
                            progress={progress}
                            searchError={searchError}
                            suggestions={suggestions}
                            missed={missed}
                            selected={selected}
                            suggestionMeta={suggestionMeta}
                            onLocate={locate}
                            onShape={setShape}
                            onLength={setLength}
                            onAscend={setAscend}
                            onToggleWind={() => setWindOpt(v => !v)}
                            onFind={find}
                            onCancel={() => {
                                search.current?.abort()
                                setSearching(false)
                                setProgress(null)
                            }}
                            onChoose={(list, i) => {
                                choose(list, i)
                                setSheet(false)
                            }}
                        />
                    )}
                    <LookupsToggle on={settings.lookups} onChange={lookups => onSettings({ lookups })} />
                </div>
            </aside>

            <div className="stage">
                <Suspense fallback={<div className="map" />}>
                    <MapView
                        key={state.owner}
                        owner={state.owner}
                        dark={dark}
                        mode={tab === 'draw' ? 'draw' : 'pick'}
                        strokes={state.strokes}
                        route={state.route?.coords ?? null}
                        sections={state.route?.sections}
                        distance={state.route?.distance ?? 0}
                        stops={state.route?.stops}
                        climbs={mapClimbs}
                        warnings={warnings}
                        alternatives={alternatives}
                        selected={selected}
                        start={tab === 'find' ? start : null}
                        rider={position !== null && analysis ? analysis.profile.position[position] : null}
                        fit={state.fit}
                        focus={focus}
                        approaches={approaches}
                        approachesLoading={approachesLoading}
                        onLoadApproaches={focus ? () => loadApproachesFor(focus.point) : undefined}
                        onUseApproach={applyApproach}
                        onClearFocus={clearFocus}
                        onAddFocusPoint={pt => planner.addStroke([pt])}
                        onStroke={planner.addStroke}
                        onReopen={planner.reopen}
                        onRemovePoint={remove}
                        onMovePoint={planner.movePoint}
                        onDragRoute={planner.dragRoute}
                        onTap={p => {
                            forget()
                            setStart(p)
                        }}
                        onSelect={i => suggestions && choose(suggestions, i)}
                        onCentre={p => (centre.current = p)}
                    >
                        {tab === 'draw' && (
                            <div className="map-tools icon-row" role="group" aria-label="Strecke bearbeiten">
                                <button
                                    className="icon"
                                    onClick={planner.undo}
                                    disabled={!state.past.length}
                                    title="Rückgängig (Strg+Z)"
                                >
                                    <Undo2 size={20} />
                                    <span className="sr">Zurück</span>
                                </button>
                                <button
                                    className="icon"
                                    onClick={planner.redo}
                                    disabled={!state.future.length}
                                    title="Wiederholen (Strg+Umschalt+Z)"
                                >
                                    <Redo2 size={20} />
                                    <span className="sr">Vor</span>
                                </button>
                                <button
                                    className="icon"
                                    onClick={planner.reverse}
                                    disabled={!state.route}
                                    title="Fahrtrichtung umkehren"
                                >
                                    <ArrowLeftRight size={20} />
                                    <span className="sr">Umkehren</span>
                                </button>
                                <button
                                    className="icon"
                                    onClick={() => planner.addStroke([first])}
                                    disabled={!open}
                                    title="Runde schließen: zurück zum Start"
                                >
                                    <Repeat size={20} />
                                    <span className="sr">Zurück zum Start</span>
                                </button>
                                <button
                                    className="icon"
                                    onClick={planner.clear}
                                    disabled={!state.strokes.length}
                                    title="Neue Strecke beginnen"
                                >
                                    <Trash2 size={20} />
                                    <span className="sr">Leeren</span>
                                </button>
                            </div>
                        )}
                    </MapView>
                </Suspense>
                {tab === 'draw' && !state.strokes.length && !warnings.length && (
                    <p className="map-hint">Zieh eine Linie oder tippe Orte an, die du besuchen willst.</p>
                )}
                {warnings.length > 0 && !state.error && (
                    <div className={`map-warning warning-${warnings[0].severity}`} role="status">
                        <AlertTriangle size={18} aria-hidden="true" />
                        <span>
                            <b>{warnings[0].title}</b>
                            {warnings.length > 1 ? ` (+${warnings.length - 1} weitere)` : ''}
                        </span>
                        {state.route && (
                            <a className="link" href="#/strecke">
                                Details
                            </a>
                        )}
                    </div>
                )}
                {!warnings.length && unchecked.length > 0 && state.route && !state.error && (
                    <div className="map-warning warning-warn" role="status">
                        <span>Sperren ließen sich nicht vollständig prüfen.</span>
                        <a className="link" href="#/strecke">
                            Details
                        </a>
                    </div>
                )}
                {!settings.lookups && (state.route || focus?.isPass) && !state.error && (
                    <div className="map-warning warning-warn" role="status">
                        <span>Sperren nicht geprüft: automatische Abfragen sind aus.</span>
                    </div>
                )}
                {wayDeviation &&
                    !warnings.length &&
                    !(unchecked.length > 0 && state.route) &&
                    !(!settings.lookups && (state.route || focus?.isPass)) &&
                    !state.error && (
                        <div className="map-warning warning-warn" role="status">
                            <AlertTriangle size={18} aria-hidden="true" />
                            <span>{wayDeviation.message}</span>
                        </div>
                    )}
                {state.error && (
                    <div className="map-error" role="alert">
                        <p>
                            <b>{state.error}</b>
                        </p>
                        {state.offline && (
                            <p>Ohne ihn gibt es keine neuen Strecken. Gespeicherte Touren gehen trotzdem.</p>
                        )}
                        <button className="button" onClick={planner.retry}>
                            <RefreshCw size={18} /> Nochmal versuchen
                        </button>
                    </div>
                )}
                {(state.routing || searching) && (
                    <div className="working" role="status" aria-label="Strecke wird berechnet" />
                )}
                {slowRouting && !state.error && (
                    <p className="map-working-note" role="status">
                        Berechne Strecke — neue Kartenregion wird ggf. automatisch geladen …
                    </p>
                )}
            </div>
            {state.route && analysis && (
                <section
                    className={`dock result ${state.routing ? 'stale' : ''}`}
                    aria-label="Ergebnis"
                    aria-busy={state.routing}
                >
                    <RouteHero
                        analysis={analysis}
                        typeId={state.typeId}
                        height={mobile ? 104 : 156}
                        position={position}
                        onPosition={setPosition}
                        placeNames={state.route.placeNames}
                        warnings={warnings}
                    />
                    <div className="dock-bar">
                        <dl className="figures">
                            <div>
                                <dd>{km(state.route.distance)}</dd>
                                <dt>{state.route.walking?.length ? walkingLabel(state.route.walking) : 'Länge'}</dt>
                            </div>
                            <div>
                                <dd>{hm(state.route.ascend)}</dd>
                                <dt>bergauf</dt>
                            </div>
                            <div>
                                <dd>{duration(analysis.times[analysis.times.length - 1])}</dd>
                                <dt>{state.route.walking?.length ? 'inkl. Schieben' : 'Fahrzeit'}</dt>
                            </div>
                            {state.route.facts && (
                                <div className="extra">
                                    <dd>{percent(state.route.facts.unpaved)}</dd>
                                    <dt>Unbefestigt</dt>
                                </div>
                            )}
                            {state.route.facts?.cycleway !== undefined && (
                                <div className="extra">
                                    <dd>{percent(state.route.facts.cycleway)}</dd>
                                    <dt>Radweg</dt>
                                </div>
                            )}
                        </dl>
                        <form
                            className="save"
                            onSubmit={e => {
                                e.preventDefault()
                                onSave()
                            }}
                        >
                            <input
                                aria-label="Name der Tour"
                                placeholder="Name der Tour"
                                maxLength={80}
                                value={state.name}
                                onChange={e => planner.setName(e.target.value)}
                            />
                            <button className="button primary" disabled={state.routing || !!state.error}>
                                {isSaved ? <Check size={18} /> : <Save size={18} />}{' '}
                                {isSaved ? 'Gespeichert' : 'Speichern'}
                            </button>
                            <a className="button" href="#/strecke" title="Streckenprofil und Anstiege">
                                <Mountain size={18} /> <span>Profil</span>
                            </a>
                            <details
                                className="menu"
                                onBlur={e => {
                                    if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false
                                }}
                            >
                                <summary className="button" title="Exportieren">
                                    <Share size={18} /> <span>Export</span>
                                </summary>
                                <ExportButtons
                                    name={state.name || `${type.name} ${km(state.route.distance)}`}
                                    route={state.route}
                                    notify={notify}
                                />
                            </details>
                        </form>
                    </div>
                </section>
            )}
        </main>
    )
}

/** Stable array for the map, so that hovering the profile does not redraw the lines. */
function useAlternatives(found: Suggestion[] | undefined) {
    const cache = useRef<{ found?: Suggestion[]; list: Suggestion['route']['coords'][] }>({ list: NO_ROUTES })
    if (cache.current.found !== found) cache.current = { found, list: found?.map(s => s.route.coords) ?? NO_ROUTES }
    return cache.current.list
}
