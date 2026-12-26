import {
    AlertTriangle,
    ArrowLeftRight,
    Check,
    ChevronDown,
    ChevronUp,
    LocateFixed,
    MapPin,
    Mountain,
    Redo2,
    RefreshCw,
    Repeat,
    Save,
    Search as SearchIcon,
    Share,
    Trash2,
    Undo2,
    Wind,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { compass, duration, hm, int, km, percent } from '../lib/format'
import { findApproaches, type ClimbApproach } from '../lib/approaches'
import { checkPassPoint, checkRouteClosures, type RouteWarning } from '../lib/closures'
import type { PlaceResult } from '../lib/places'
import { buildProfile, rideTimes } from '../lib/profile'
import { RIDE_TYPES, rideType, WAYS, type RideType, type WaysId } from '../lib/rideTypes'
import { RoutingError, type Point2 } from '../lib/routing'
import { isFreehand } from '../lib/sketch'
import { loadSyncToken, loadViewport, type Settings } from '../lib/store'
import { fits, suggest, type Range, type Search, type Shape, type Suggestion } from '../lib/suggest'
import { analyzeWind, fetchWind, formatHalfWind, windCompass, type LiveWeather } from '../lib/weather'
import type { Planner as PlannerApi } from '../usePlanner'
import { ExportButtons, MiniProfile, type Notify } from './bits'
import { Fidelity, PlaceSearch, PointList, RangeField, Ridge, RIDGES, WaysNote } from './planner/Controls'
import RouteHero, { useAnalysis } from './RouteHero'
import { useMediaQuery } from './useMediaQuery'

const MapView = lazy(() => import('./MapView'))

const SHAPES: { id: Shape; name: string }[] = [
    { id: 'loop', name: 'Rundkurs' },
    { id: 'return', name: 'Hin und zurück' },
    { id: 'oneway', name: 'Nur hin' },
]

const ANY_ASCEND: Range = [0, Infinity]
/** About 10 % either side of the usual length. */
const usualLength = ({ length: { initial, step } }: RideType): Range => {
    const slack = Math.max(step, Math.round((initial * 0.1) / step) * step)
    return [initial - slack, initial + slack]
}
const ascendLimit = (length: Range) => Math.max(100, Math.round((length[1] * 40) / 100) * 100)

const NO_ROUTES: never[] = []

interface Props {
    planner: PlannerApi
    settings: Settings
    dark: boolean
    isSaved: boolean
    onSave: () => void
    notify: Notify
}

export default function Planner({ planner, settings, dark, isSaved, onSave, notify }: Props) {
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
    const [warnings, setWarnings] = useState<RouteWarning[]>([])
    const [slowRouting, setSlowRouting] = useState(false)
    const centre = useRef<Point2>(loadViewport()?.center ?? [15.4395, 47.0707])
    const search = useRef<AbortController>(undefined)
    const approachAbort = useRef<AbortController>(undefined)

    useEffect(() => setPosition(null), [state.route])

    // Check pass/road closures & summit snow for active route (or searched pass before drawing)
    useEffect(() => {
        const controller = new AbortController()
        if (analysis) {
            const t = window.setTimeout(() => {
                checkRouteClosures(analysis.profile, loadSyncToken(), controller.signal).then(r => {
                    if (!controller.signal.aborted) setWarnings(r.warnings)
                })
            }, 400)
            return () => {
                window.clearTimeout(t)
                controller.abort()
            }
        }
        if (focus?.isPass) {
            checkPassPoint(focus.point, loadSyncToken(), controller.signal).then(r => {
                if (!controller.signal.aborted) setWarnings(r.warnings)
            })
            return () => controller.abort()
        }
        setWarnings([])
        return () => controller.abort()
    }, [analysis, focus])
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

    const forget = () => {
        search.current?.abort()
        setSearching(false)
        setProgress(null)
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
        const wanted: Search = { start: from, typeId: state.typeId, shape, length, ascend, ways: state.ways, wind: liveWind }
        try {
            const result = await suggest(wanted, controller.signal, (done, total) => setProgress([done, total]))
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
                if (!found.length) notify('Keine größeren Anstiegs-Auffahrten (≥ 50 Hm, ≥ 3 %) zu diesem Punkt gefunden.')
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

    const useApproach = (approach: ClimbApproach) => {
        setTab('draw')
        planner.addStroke([approach.start])
        planner.addStroke([approach.summit])
        clearFocus()
    }

    const maxAscend = ascendLimit(length)
    const suggestions = found?.list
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
                const seconds = rideTimes(prof, settings, type.effort, type.crr, activeWind).at(-1)!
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
            <aside className={`panel ${sheet ? 'open' : ''}`} style={{ '--sky': `light-dark(${type.sky[0]}, ${type.sky[1]})` } as React.CSSProperties}>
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
                                <label key={t.id} style={{ '--sky': `light-dark(${t.sky[0]}, ${t.sky[1]})` } as React.CSSProperties}>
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
                    {state.route?.facts && <WaysNote facts={state.route.facts} ways={state.ways} />}

                    {tab === 'draw' ? (
                        <section className="block">
                            {freehand && <Fidelity value={state.fidelity} onChange={planner.setFidelity} />}
                            {!!state.strokes.length && (
                                <p className="dim">
                                    {freehand
                                        ? 'Tippe auf einen Punkt oder das Ende einer Linie, um sie zu entfernen.'
                                        : 'Punkt antippen, um ihn zu entfernen. Ziehen, um ihn zu verschieben.'}
                                </p>
                            )}
                            <PointList strokes={state.strokes} stops={state.route?.stops} onRemove={remove} />
                        </section>
                    ) : (
                        <section className="block">
                            <div className="start-row">
                                <MapPin size={20} />
                                <p>{start ? 'Start ist gesetzt. Tippe auf die Karte, um ihn zu verschieben.' : 'Start ist die Kartenmitte. Tippe auf die Karte, um ihn zu setzen.'}</p>
                                <button className="icon" onClick={locate} title="Mein Standort" aria-label="Mein Standort als Start">
                                    <LocateFixed size={20} />
                                </button>
                            </div>
                            <div className="tabs" role="group" aria-label="Form der Strecke">
                                {SHAPES.map(s => (
                                    <button key={s.id} aria-pressed={shape === s.id} onClick={() => setShape(s.id)}>
                                        {s.name}
                                    </button>
                                ))}
                            </div>
                            <RangeField
                                label={type.id === 'crit' ? 'Länge pro Runde' : 'Länge'}
                                text={`${length.map(v => v.toLocaleString('de-AT')).join(' bis ')} km`}
                                {...type.length}
                                value={length}
                                onChange={next => {
                                    setLength(next)
                                    const limit = ascendLimit(next)
                                    setAscend(([lo, hi]) => [Math.min(lo, limit - 50), hi >= limit ? Infinity : hi])
                                }}
                            />
                            <RangeField
                                label="Höhenmeter"
                                text={ascendText(ascend)}
                                min={0}
                                max={maxAscend}
                                step={maxAscend > 400 ? 50 : 10}
                                value={[ascend[0], Math.min(ascend[1], maxAscend)]}
                                onChange={([lo, hi]) => setAscend([lo, hi >= maxAscend ? Infinity : hi])}
                            />
                            <button
                                type="button"
                                className={`button wide wind-opt ${windOpt ? 'active' : ''}`}
                                aria-pressed={windOpt}
                                onClick={() => setWindOpt(v => !v)}
                                title="Runden so wählen, dass du erst in den Wind und mit Rückenwind heim fährst"
                            >
                                <Wind size={18} />
                                <span>
                                    {windOpt && searchWind
                                        ? `Rückenwind heim (${int(searchWind.speedKmh)} km/h ${windCompass(searchWind.fromDeg)} · ${int(searchWind.tempC)} °C)`
                                        : 'Rückenwind heim (Live-Wind)'}
                                </span>
                            </button>
                            <div className="find-actions">
                                <button className="button primary wide" onClick={find} disabled={searching}>
                                    <SearchIcon size={18} />{' '}
                                    {searching
                                        ? progress && progress[1] > 0
                                            ? `Suche … ${progress[0]}/${progress[1]}`
                                            : 'Suche in alle Richtungen …'
                                        : 'Strecken suchen'}
                                </button>
                                {searching && (
                                    <button
                                        type="button"
                                        className="button"
                                        onClick={() => {
                                            search.current?.abort()
                                            setSearching(false)
                                            setProgress(null)
                                        }}
                                    >
                                        Abbrechen
                                    </button>
                                )}
                            </div>
                            <div role="status">
                                {searchError && <p className="error">{searchError}</p>}
                                {suggestions && !suggestions.length && (
                                    <p className="error">Ab hier passt nichts zu deiner Länge. Ändere sie oder verschiebe den Start.</p>
                                )}
                                {missed && (
                                    <p className="error">In deinen Grenzen habe ich ab hier nichts gefunden. Das kommt am nächsten:</p>
                                )}
                            </div>
                            {!!suggestions?.length && (
                                <ol className="found">
                                    {suggestions.map((s, i) => (
                                        <li key={s.heading}>
                                            <button
                                                aria-pressed={selected === i}
                                                onClick={() => {
                                                    choose(suggestions, i)
                                                    setSheet(false)
                                                }}
                                            >
                                                <MiniProfile coords={s.route.coords} />
                                                <b>Richtung {compass(s.heading)}</b>
                                                <span>
                                                    {km(s.route.distance)}, {hm(s.route.ascend)}, {duration(suggestionMeta[i]?.seconds ?? 0)}
                                                </span>
                                                <span className="dim">
                                                    {[reason(s, type.id, state.ways), suggestionMeta[i]?.windNote].filter(Boolean).join(' · ')}
                                                </span>
                                            </button>
                                        </li>
                                    ))}
                                </ol>
                            )}
                        </section>
                    )}
                </div>
            </aside>

            <div className="stage">
                <Suspense fallback={<div className="map" />}>
                    <MapView
                        dark={dark}
                        mode={tab === 'draw' ? 'draw' : 'pick'}
                        strokes={state.strokes}
                        route={state.route?.coords ?? null}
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
                        onUseApproach={useApproach}
                        onClearFocus={clearFocus}
                        onAddFocusPoint={pt => planner.addStroke([pt])}
                        onStroke={planner.addStroke}
                        onRemovePoint={remove}
                        onMovePoint={planner.movePoint}
                        onTap={p => {
                            forget()
                            setStart(p)
                        }}
                        onSelect={i => suggestions && choose(suggestions, i)}
                        onCentre={p => (centre.current = p)}
                    >
                        {tab === 'draw' && (
                            <div className="map-tools icon-row" role="group" aria-label="Strecke bearbeiten">
                                <button className="icon" onClick={planner.undo} disabled={!state.past.length} title="Rückgängig (Strg+Z)">
                                    <Undo2 size={20} />
                                    <span className="sr">Zurück</span>
                                </button>
                                <button className="icon" onClick={planner.redo} disabled={!state.future.length} title="Wiederholen (Strg+Umschalt+Z)">
                                    <Redo2 size={20} />
                                    <span className="sr">Vor</span>
                                </button>
                                <button className="icon" onClick={planner.reverse} disabled={!state.route} title="Fahrtrichtung umkehren">
                                    <ArrowLeftRight size={20} />
                                    <span className="sr">Umkehren</span>
                                </button>
                                <button className="icon" onClick={() => planner.addStroke([first])} disabled={!open} title="Runde schließen: zurück zum Start">
                                    <Repeat size={20} />
                                    <span className="sr">Zurück zum Start</span>
                                </button>
                                <button className="icon" onClick={planner.clear} disabled={!state.strokes.length} title="Neue Strecke beginnen">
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
                {state.error && (
                    <div className="map-error" role="alert">
                        <p>
                            <b>{state.error}</b>
                        </p>
                        {state.offline && <p>Ohne ihn gibt es keine neuen Strecken. Gespeicherte Touren gehen trotzdem.</p>}
                        <button className="button" onClick={planner.retry}>
                            <RefreshCw size={18} /> Nochmal versuchen
                        </button>
                    </div>
                )}
                {(state.routing || searching) && <div className="working" role="status" aria-label="Strecke wird berechnet" />}
                {slowRouting && !state.error && (
                    <p className="map-working-note" role="status">
                        Berechne Strecke — neue Kartenregion wird ggf. automatisch geladen …
                    </p>
                )}
            </div>
            {state.route && analysis && (
                <section className={`dock result ${state.routing ? 'stale' : ''}`} aria-label="Ergebnis" aria-busy={state.routing}>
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
                                <dt>Länge</dt>
                            </div>
                            <div>
                                <dd>{hm(state.route.ascend)}</dd>
                                <dt>bergauf</dt>
                            </div>
                            <div>
                                <dd>{duration(analysis.times[analysis.times.length - 1])}</dd>
                                <dt>Fahrzeit</dt>
                            </div>
                            {state.route.facts && (
                                <div className="extra">
                                    <dd>{percent(state.route.facts.unpaved)}</dd>
                                    <dt>Schotter</dt>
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
                            <button className="button primary" disabled={state.routing}>
                                {isSaved ? <Check size={18} /> : <Save size={18} />} {isSaved ? 'Gespeichert' : 'Speichern'}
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
                                <ExportButtons name={state.name || `${type.name} ${km(state.route.distance)}`} route={state.route} notify={notify} />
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

/** The one fact that shows how well a suggestion fits the ride type. */
function reason({ route }: Suggestion, typeId: string, ways: WaysId): string {
    const f = route.facts
    if (!f) return ''
    if (ways === 'bike' || ways === 'bikeonly') return `${percent(f.cycleway ?? 0)} Radweg`
    if (ways === 'side') return `${percent(1 - (f.main ?? 0))} abseits größerer Straßen`
    const quiet = `${percent(1 - f.busy)} abseits großer Straßen`
    switch (typeId) {
        case 'schnell':
            return `${percent(f.unpaved)} Schotter, ${int(Math.round(f.turnsPerKm * 10))} Abzweigungen auf 10 km`
        case 'huegelig':
            return `${int(f.climbPerKm)} Hm pro Kilometer`
        case 'gravel':
            return `${percent(f.unpaved)} Schotter und Naturweg`
        case 'crit':
            return `${int(route.ascend)} Hm pro Runde, ${quiet}`
        case 'tt':
            return `${int(f.climbPerKm)} Hm pro Kilometer, ${int(Math.round(f.turnsPerKm * 10))} Abzweigungen auf 10 km`
        case 'genuss':
            return `${percent(f.network)} auf ausgeschilderten Radrouten`
        default:
            return quiet
    }
}

function ascendText([min, max]: Range): string {
    if (max === Infinity) return min ? `ab ${hm(min)}` : 'egal'
    return min ? `${int(min)} bis ${hm(max)}` : `bis ${hm(max)}`
}
