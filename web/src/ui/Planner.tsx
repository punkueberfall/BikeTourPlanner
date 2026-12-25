import { ArrowLeftRight, ChevronDown, ChevronUp, LocateFixed, MapPin, Mountain, Redo2, RefreshCw, Repeat, Save, Share, Search as SearchIcon, Trash2, Undo2, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { compass, duration, hm, int, km, percent } from '../lib/format'
import { buildProfile, rideTimes } from '../lib/profile'
import { RIDE_TYPES, rideType, WAYS, type RideType, type RouteFacts, type WaysId } from '../lib/rideTypes'
import { metres, RoutingError, type Point2, type Stop } from '../lib/routing'
import { isFreehand, type Stroke } from '../lib/sketch'
import type { Settings } from '../lib/store'
import { fits, suggest, type Range, type Search, type Shape, type Suggestion } from '../lib/suggest'
import type { Planner as PlannerApi } from '../usePlanner'
import { ExportButtons, MiniProfile, type Notify } from './bits'
import RouteHero, { useAnalysis } from './RouteHero'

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
    onSave: () => void
    notify: Notify
}

export default function Planner({ planner, settings, dark, onSave, notify }: Props) {
    const { state } = planner
    const type = rideType(state.typeId)
    const [tab, setTab] = useState<'draw' | 'find'>('draw')
    /** phones only: the settings slide over the map */
    const [sheet, setSheet] = useState(false)
    const [position, setPosition] = useState<number | null>(null)
    const analysis = useAnalysis(state.route, state.typeId, settings)

    const [start, setStart] = useState<Point2 | null>(null)
    const [shape, setShape] = useState<Shape>('loop')
    const [length, setLength] = useState(() => usualLength(type))
    const [ascend, setAscend] = useState(ANY_ASCEND)
    const [found, setFound] = useState<{ list: Suggestion[]; search: Search } | null>(null)
    const [selected, setSelected] = useState<number | null>(null)
    const [searching, setSearching] = useState(false)
    const [searchError, setSearchError] = useState('')
    const centre = useRef<Point2>([15.4395, 47.0707])
    const search = useRef<AbortController>(undefined)

    useEffect(() => setPosition(null), [state.route])
    useEffect(() => () => search.current?.abort(), [])

    const forget = () => {
        search.current?.abort()
        setSearching(false)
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
        const wanted: Search = { start: from, typeId: state.typeId, shape, length, ascend, ways: state.ways }
        try {
            const result = await suggest(wanted, controller.signal)
            setFound({ list: result, search: wanted })
            if (result.length) choose(result, 0)
        } catch (e) {
            if (controller.signal.aborted) return
            setSearchError(e instanceof RoutingError ? e.message : 'Die Suche ist fehlgeschlagen.')
        }
        setSearching(false)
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
                setStart([p.coords.longitude, p.coords.latitude])
            },
            () => notify('Dein Standort ist nicht verfügbar. Tippe den Start auf der Karte an.'),
        )

    const maxAscend = ascendLimit(length)
    const suggestions = found?.list
    const missed = !!suggestions?.length && !fits(suggestions[0].route, found!.search)
    const freehand = isFreehand(state.strokes)
    const [first, last] = [state.strokes[0]?.[0], state.strokes.at(-1)?.[0]]
    const open = !freehand && state.strokes.length > 1 && (first[0] !== last![0] || first[1] !== last![1])
    const alternatives = useAlternatives(tab === 'find' ? suggestions : undefined)

    return (
        <main className="planner">
            <aside className={`panel ${sheet ? 'open' : ''}`} style={{ '--sky': `light-dark(${type.sky[0]}, ${type.sky[1]})` } as React.CSSProperties}>
                <button className="sheet-bar" aria-expanded={sheet} onClick={() => setSheet(!sheet)}>
                    <span>
                        <b>{type.name}</b> {WAYS.find(w => w.id === state.ways)!.name}
                    </span>
                    {sheet ? <ChevronDown size={22} /> : <ChevronUp size={22} />}
                </button>
                <div className="panel-body">
                <div className="tabs" role="group" aria-label="Art der Planung">
                    <button aria-pressed={tab === 'draw'} onClick={() => setTab('draw')}>
                        Selbst zeichnen
                    </button>
                    <button aria-pressed={tab === 'find'} onClick={() => setTab('find')}>
                        Strecke finden
                    </button>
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
                    <p className="dim">{type.hint}.</p>
                </fieldset>
                <label className="ways">
                    Welche Wege?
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
                        <button className="button primary wide" onClick={find} disabled={searching}>
                            <SearchIcon size={18} /> {searching ? 'Suche in alle Richtungen …' : 'Strecken suchen'}
                        </button>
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
                                        <button aria-pressed={selected === i} onClick={() => {
                                                choose(suggestions, i)
                                                setSheet(false)
                                            }}>
                                            <MiniProfile coords={s.route.coords} />
                                            <b>Richtung {compass(s.heading)}</b>
                                            <span>
                                                {km(s.route.distance)}, {hm(s.route.ascend)},{' '}
                                                {duration(rideTimes(buildProfile(s.route.coords, s.route.distance), settings, type.effort, type.crr).at(-1)!)}
                                            </span>
                                            <span className="dim">{reason(s, type.id, state.ways)}</span>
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
                        corridor={tab === 'draw' ? state.corridor : null}
                        route={state.route?.coords ?? null}
                        alternatives={alternatives}
                        selected={selected}
                        start={tab === 'find' ? start : null}
                        rider={position !== null && analysis ? analysis.profile.position[position] : null}
                        fit={state.fit}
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
                {tab === 'draw' && !state.strokes.length && (
                    <p className="map-hint">Zieh eine Linie oder tippe Orte an, die du besuchen willst.</p>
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
                {state.routing && <div className="working" role="status" aria-label="Strecke wird berechnet" />}
            </div>
            {state.route && analysis && (
                <section className={`dock result ${state.routing ? 'stale' : ''}`} aria-label="Ergebnis" aria-busy={state.routing}>
                    <RouteHero
                        analysis={analysis}
                        typeId={state.typeId}
                        height={window.innerWidth < 800 ? 104 : 156}
                        position={position}
                        onPosition={setPosition}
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
                                <Save size={18} /> Speichern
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

/** Heights that show what each ride type feels like, 0..10. */
const RIDGES: Record<string, number[]> = {
    tour: [2, 4, 3, 6, 4, 5, 2],
    schnell: [2, 3, 3, 4, 4, 3, 3],
    huegelig: [1, 8, 3, 10, 4, 9, 2],
    gravel: [2, 5, 4, 7, 6, 8, 4],
    crit: [3, 3, 4, 3, 3, 4, 3],
    tt: [2, 2, 2, 2, 2, 2, 2],
    genuss: [3, 4, 5, 5, 4, 3, 3],
}

function Ridge({ heights }: { heights: number[] }) {
    const x = (i: number) => (i / (heights.length - 1)) * 80
    const y = (h: number) => 32 - h * 2.4
    // curves through the middle of each pair, so the ridge has no corners
    const road =
        `M0 ${y(heights[0])}` +
        heights
            .slice(0, -1)
            .map((h, i) => `Q${x(i)} ${y(h)} ${(x(i) + x(i + 1)) / 2} ${(y(h) + y(heights[i + 1])) / 2}`)
            .join('') +
        `L80 ${y(heights[heights.length - 1])}`
    return (
        <svg viewBox="0 0 80 36" preserveAspectRatio="none" aria-hidden="true">
            <path d={`${road}V36H0Z`} />
            <path className="ridge-road" d={road} />
        </svg>
    )
}

function ascendText([min, max]: Range): string {
    if (max === Infinity) return min ? `ab ${hm(min)}` : 'egal'
    return min ? `${int(min)} bis ${hm(max)}` : `bis ${hm(max)}`
}

interface RangeFieldProps {
    label: string
    text: string
    min: number
    max: number
    step: number
    value: Range
    onChange: (value: Range) => void
}

/** One slider with a lower and an upper limit, at least one step apart. */
function RangeField({ label, text, min, max, step, value: [from, to], onChange }: RangeFieldProps) {
    const share = (v: number) => (v - min) / (max - min)
    const input = { type: 'range', min, max, step }
    return (
        <div className="range" role="group" aria-label={label}>
            <span>
                {label}
                <output>{text}</output>
            </span>
            <div className="dual" style={{ '--from': share(from), '--to': share(to) } as React.CSSProperties}>
                <input
                    {...input}
                    aria-label={`${label} mindestens`}
                    value={from}
                    onChange={e => onChange([Math.min(Number(e.target.value), to - step), to])}
                />
                <input
                    {...input}
                    aria-label={`${label} höchstens`}
                    value={to}
                    onChange={e => onChange([from, Math.max(Number(e.target.value), from + step)])}
                />
            </div>
        </div>
    )
}

/** Everything the user has set on the map, in riding order. The numbers match the map. */
function PointList({ strokes, stops, onRemove }: { strokes: Stroke[]; stops?: Stop[]; onRemove: (index: number) => void }) {
    if (!strokes.length) return null
    const last = strokes.length - 1
    return (
        <ol className="points" aria-label="Gewählte Punkte">
            {strokes.map((stroke, i) => {
                const [p] = stroke
                const same = (s?: Stop) => s?.point[0] === p[0] && s.point[1] === p[1]
                // while a new route is on its way the order may differ, but the street names still hold
                const stop = same(stops?.[i]) ? stops![i] : undefined
                const line = stroke.length > 1
                const role = i === 0 ? 'Start' : i === last ? 'Ziel' : `Punkt ${i + 1}`
                const name = line ? 'Gezogene Linie' : (stop ?? stops?.find(same))?.name || role
                const length = stroke.reduce((sum, q, k) => sum + (k ? metres(stroke[k - 1], q) : 0), 0)
                return (
                    <li key={i}>
                        <i className={i === 0 ? 'first' : i === last ? 'last' : ''}>{i + 1}</i>
                        <span>
                            <b>{name}</b>
                            <span className="dim">
                                {[name === role ? '' : role, line ? km(length) : stop && i ? `bei ${km(stop.at)}` : ''].filter(Boolean).join(', ')}
                            </span>
                        </span>
                        <button className="icon" onClick={() => onRemove(i)} aria-label={`${role} entfernen: ${name}`} title="Entfernen">
                            <X size={18} />
                        </button>
                    </li>
                )
            })}
        </ol>
    )
}

/** "Only" is not possible everywhere; says so instead of pretending. */
function WaysNote({ facts: { cycleway, main, busy }, ways }: { facts: RouteFacts; ways: WaysId }) {
    const text =
        ways === 'bikeonly' && cycleway !== undefined && cycleway < 0.995
            ? `Durchgehend Radweg gibt es hier nicht: ${percent(cycleway)} sind es, der Rest führt möglichst über Nebenstraßen.`
            : ways === 'side' && main !== undefined && main >= 0.005
              ? `Ganz ohne größere Straße geht es hier nicht: ${percent(main)} bleiben.`
              : `${percent(busy)} auf Landes- und Bundesstraßen.`
    return <p className="dim ways-note">{text}</p>
}

/** The core idea made visible: your scribble stays, the route bends from the good road towards it. */
function Fidelity({ value, onChange }: { value: number; onChange: (value: number) => void }) {
    const n = 40
    const t = value / 100
    const at = (k: number, closeness: number) => {
        const s = k / n
        const drawn = 30 + Math.sin(s * 9.5) * 11 + Math.sin(s * 23) * 5
        const road = 30 + Math.sin(s * 3.1 + 0.4) * 9
        return `${(8 + s * 284).toFixed(1)} ${(road + (drawn - road) * closeness).toFixed(1)}`
    }
    const path = (closeness: number) => `M${Array.from({ length: n + 1 }, (_, k) => at(k, closeness)).join('L')}`
    return (
        <label className="fidelity">
            <span className="sr">Wie genau soll die Strecke deiner Linie folgen?</span>
            <svg viewBox="0 0 300 60" aria-hidden="true">
                <path className="fidelity-sketch" d={path(1)} />
                <path className="fidelity-case" d={path(t * 0.94)} />
                <path className="fidelity-route" d={path(t * 0.94)} />
            </svg>
            <input
                type="range"
                min={0}
                max={100}
                value={value}
                onChange={e => onChange(Number(e.target.value))}
                aria-valuetext={`${value} Prozent`}
            />
            <span className="ends" aria-hidden="true">
                <span>gute Straßen</span>
                <span>meine Linie</span>
            </span>
        </label>
    )
}
