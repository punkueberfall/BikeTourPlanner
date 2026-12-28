import { ChevronDown, ChevronUp, GripVertical, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { km, percent } from '../../lib/format'
import { searchPlaces, type PlaceResult } from '../../lib/places'
import type { RouteFacts, WaysId } from '../../lib/rideTypes'
import { metres, type Point2, type Stop } from '../../lib/routing'
import type { Stroke } from '../../lib/sketch'
import type { Range } from '../../lib/suggest'

/** Heights that show what each ride type feels like, 0..10. */
export const RIDGES: Record<string, number[]> = {
    tour: [2, 4, 3, 6, 4, 5, 2],
    schnell: [2, 3, 3, 4, 4, 3, 3],
    huegelig: [1, 8, 3, 10, 4, 9, 2],
    gravel: [2, 5, 4, 7, 6, 8, 4],
    crit: [3, 3, 4, 3, 3, 4, 3],
    tt: [2, 2, 2, 2, 2, 2, 2],
    genuss: [3, 4, 5, 5, 4, 3, 3],
}

export function Ridge({ heights }: { heights: number[] }) {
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
export function RangeField({ label, text, min, max, step, value: [from, to], onChange }: RangeFieldProps) {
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

/** Everything the user has set on the map, in riding order. Supports drag-and-drop & keyboard reordering. */
export function PointList({
    strokes,
    stops,
    onRemove,
    onReorder,
}: {
    strokes: Stroke[]
    stops?: Stop[]
    onRemove: (index: number) => void
    onReorder?: (from: number, to: number) => void
}) {
    const [dragFrom, setDragFrom] = useState<number | null>(null)
    const [dragOver, setDragOver] = useState<number | null>(null)
    const strokeKeys = useRef(new WeakMap<Stroke, number>())
    const nextKey = useRef(0)
    const handleRefs = useRef<(HTMLButtonElement | null)[]>([])
    const pendingFocus = useRef<{ stroke: Stroke; to: number } | null>(null)

    useEffect(() => {
        handleRefs.current.length = strokes.length
        const pending = pendingFocus.current
        if (!pending) return
        pendingFocus.current = null
        const nextIndex = strokes.indexOf(pending.stroke)
        const target = nextIndex >= 0 ? nextIndex : pending.to
        handleRefs.current[target]?.focus()
    }, [strokes])

    if (!strokes.length) return null
    const keyFor = (stroke: Stroke) => {
        let key = strokeKeys.current.get(stroke)
        if (key === undefined) {
            key = nextKey.current++
            strokeKeys.current.set(stroke, key)
        }
        return key
    }
    const last = strokes.length - 1
    const canReorder = !!onReorder && strokes.length > 1
    return (
        <ol className={`points ${canReorder ? 'points-sortable' : ''}`} aria-label="Gewählte Punkte">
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
                    <li
                        key={keyFor(stroke)}
                        draggable={canReorder}
                        className={`${dragFrom === i ? 'dragging' : ''} ${dragOver === i && dragFrom !== i ? 'drop-target' : ''}`}
                        onDragStart={e => {
                            if (!canReorder) return
                            setDragFrom(i)
                            e.dataTransfer.effectAllowed = 'move'
                            e.dataTransfer.setData('text/plain', String(i))
                        }}
                        onDragOver={e => {
                            if (!canReorder || dragFrom === null) return
                            e.preventDefault()
                            e.dataTransfer.dropEffect = 'move'
                            if (dragOver !== i) setDragOver(i)
                        }}
                        onDrop={e => {
                            if (!canReorder) return
                            e.preventDefault()
                            const from = dragFrom ?? Number(e.dataTransfer.getData('text/plain'))
                            setDragFrom(null)
                            setDragOver(null)
                            if (Number.isInteger(from) && from !== i) onReorder(from, i)
                        }}
                        onDragEnd={() => {
                            setDragFrom(null)
                            setDragOver(null)
                        }}
                    >
                        {canReorder && (
                            <button
                                ref={el => {
                                    handleRefs.current[i] = el
                                }}
                                type="button"
                                className="point-handle"
                                aria-label={`${role} (${name}) verschieben — Pfeiltasten hoch/runter oder ziehen`}
                                title="Ziehen oder Pfeiltasten hoch/runter zum Umsortieren"
                                onKeyDown={e => {
                                    if (e.key === 'ArrowUp' && i > 0) {
                                        e.preventDefault()
                                        pendingFocus.current = { stroke, to: i - 1 }
                                        onReorder(i, i - 1)
                                    } else if (e.key === 'ArrowDown' && i < last) {
                                        e.preventDefault()
                                        pendingFocus.current = { stroke, to: i + 1 }
                                        onReorder(i, i + 1)
                                    }
                                }}
                            >
                                <GripVertical size={16} aria-hidden="true" />
                            </button>
                        )}
                        <i className={i === 0 ? 'first' : i === last ? 'last' : ''}>{i + 1}</i>
                        <span>
                            <b>{name}</b>
                            <span className="dim">
                                {[name === role ? '' : role, line ? km(length) : stop && i ? `bei ${km(stop.at)}` : '']
                                    .filter(Boolean)
                                    .join(', ')}
                            </span>
                        </span>
                        <span className="point-actions">
                            {canReorder && (
                                <span className="point-arrows">
                                    <button
                                        type="button"
                                        className="point-step"
                                        disabled={i === 0}
                                        onClick={() => onReorder(i, i - 1)}
                                        aria-label={`${role} nach oben verschieben`}
                                        title="Nach oben"
                                    >
                                        <ChevronUp size={16} aria-hidden="true" />
                                    </button>
                                    <button
                                        type="button"
                                        className="point-step"
                                        disabled={i === last}
                                        onClick={() => onReorder(i, i + 1)}
                                        aria-label={`${role} nach unten verschieben`}
                                        title="Nach unten"
                                    >
                                        <ChevronDown size={16} aria-hidden="true" />
                                    </button>
                                </span>
                            )}
                            <button
                                className="icon"
                                onClick={() => onRemove(i)}
                                aria-label={`${role} entfernen: ${name}`}
                                title="Entfernen"
                            >
                                <X size={18} />
                            </button>
                        </span>
                    </li>
                )
            })}
        </ol>
    )
}

/** "Only" is not possible everywhere; says so instead of pretending. */
export function WaysNote({ facts: { cycleway, main, busy }, ways }: { facts: RouteFacts; ways: WaysId }) {
    const text =
        ways === 'bikeonly' && cycleway !== undefined && cycleway < 0.995
            ? `Durchgehend Radweg gibt es hier nicht: ${percent(cycleway)} sind es, der Rest führt möglichst über Nebenstraßen.`
            : ways === 'side' && main !== undefined && main >= 0.005
              ? `Ganz ohne größere Straße geht es hier nicht: ${percent(main)} bleiben.`
              : `${percent(busy)} auf Landes- und Bundesstraßen.`
    return <p className="dim ways-note">{text}</p>
}

/** The core idea made visible: your scribble stays, the route bends from the good road towards it. */
export function Fidelity({ value, onChange }: { value: number; onChange: (value: number) => void }) {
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

/** Lightweight keyless Photon place / pass search to jump the map or set a search start. */
export function PlaceSearch({ bias, onPick }: { bias: () => Point2; onPick: (place: PlaceResult) => void }) {
    const [query, setQuery] = useState('')
    const [results, setResults] = useState<PlaceResult[]>([])
    const [open, setOpen] = useState(false)
    const [busy, setBusy] = useState(false)
    const abort = useRef<AbortController>(undefined)

    useEffect(() => {
        const q = query.trim()
        abort.current?.abort()
        if (q.length < 2) {
            setResults([])
            setBusy(false)
            return
        }
        setBusy(true)
        const timer = window.setTimeout(async () => {
            const controller = new AbortController()
            abort.current = controller
            try {
                const found = await searchPlaces(q, bias(), controller.signal)
                if (!controller.signal.aborted) {
                    setResults(found)
                    setOpen(true)
                }
            } catch {
                if (!controller.signal.aborted) setResults([])
            } finally {
                if (!controller.signal.aborted) setBusy(false)
            }
        }, 280)
        return () => {
            window.clearTimeout(timer)
            abort.current?.abort()
        }
    }, [query, bias])

    const select = (place: PlaceResult) => {
        onPick(place)
        setQuery('')
        setResults([])
        setOpen(false)
    }

    return (
        <div
            className="place-search"
            onBlur={e => {
                if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
            }}
        >
            <div className="place-input">
                <Search size={18} aria-hidden="true" />
                <input
                    type="search"
                    value={query}
                    onFocus={() => results.length && setOpen(true)}
                    onChange={e => {
                        setQuery(e.target.value)
                        setResults([])
                    }}
                    onKeyDown={e => {
                        if (e.key === 'Escape') {
                            setOpen(false)
                            setQuery('')
                        } else if (e.key === 'Enter' && results[0]) {
                            e.preventDefault()
                            select(results[0])
                        }
                    }}
                    placeholder="Ort oder Pass suchen …"
                    aria-label="Ort oder Pass auf der Karte suchen"
                    autoComplete="off"
                />
                {query && (
                    <button
                        type="button"
                        className="icon"
                        onClick={() => {
                            setQuery('')
                            setResults([])
                            setOpen(false)
                        }}
                        aria-label="Suche leeren"
                    >
                        <X size={16} />
                    </button>
                )}
            </div>
            {open && (results.length > 0 || busy) && (
                <ul className="place-results" role="listbox" aria-label="Suchergebnisse">
                    {busy && !results.length && <li className="place-empty">Suche …</li>}
                    {results.map((r, i) => (
                        <li key={`${r.point[0]},${r.point[1]},${i}`}>
                            <button type="button" onClick={() => select(r)}>
                                <b>{r.name}</b>
                                {r.detail && <span className="dim">{r.detail}</span>}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}
