import { AlertTriangle, Pause, Play, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { nearestProfileIndex, type RouteWarning } from '../lib/closures'
import { dec, duration, int, km } from '../lib/format'
import { placeKey } from '../lib/places'
import {
    buildProfile,
    findClimbs,
    minMax,
    rideTimes,
    type Climb,
    type Profile,
    type Rider,
    type WindConditions,
} from '../lib/profile'
import { rideType } from '../lib/rideTypes'
import { metres, type Route } from '../lib/routing'

export interface Analysis {
    profile: Profile
    climbs: Climb[]
    /** seconds since the start per profile sample */
    times: number[]
}

export function useAnalysis(route: Route | null, typeId: string, rider: Rider, wind?: WindConditions): Analysis | null {
    const terrain = useMemo(() => {
        if (!route) return null
        const profile = buildProfile(route.coords, route.distance)
        return { profile, climbs: findClimbs(profile), walking: route.walking }
    }, [route])
    return useMemo(() => {
        if (!terrain) return null
        const type = rideType(typeId)
        return { ...terrain, times: rideTimes(terrain.profile, rider, type.effort, type.crr, wind, terrain.walking) }
    }, [terrain, typeId, rider.ftp, rider.weight, wind?.speedMs, wind?.fromDeg, wind?.tempC])
}

export function useWidth<T extends HTMLElement>() {
    const ref = useRef<T>(null)
    const [width, setWidth] = useState(0)
    useEffect(() => {
        const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)))
        observer.observe(ref.current!)
        return () => observer.disconnect()
    }, [])
    return [ref, width] as const
}

/** Grade in percent around a sample. */
export function gradeAt({ elevation: e, step }: Profile, i: number): number {
    const reach = Math.max(1, Math.round(60 / Math.max(step, 1)))
    const from = Math.max(0, i - reach)
    const to = Math.min(e.length - 1, i + reach)
    return step > 0 ? ((e[to] - e[from]) / ((to - from) * step)) * 100 : 0
}

interface Props {
    analysis: Analysis
    typeId: string
    height: number
    position: number | null
    onPosition: (index: number | null) => void
    /** optional map of rounded "lon,lat" -> climb summit / destination name */
    placeNames?: Record<string, string>
    /** optional pass/road closure or summit snow notices to mark directly on the profile */
    warnings?: RouteWarning[]
    /** externally selected warning id (e.g. when clicking a notice below the profile) */
    selectedWarningId?: string | null
    onSelectWarning?: (id: string | null) => void
}

const MAJOR_CLIMB_GAIN_M = 120
const MAX_DRAWN = 600

/** Sample indices to draw: the analysis is much finer than the chart needs. Climb ends stay, so markings lie on the road. */
function drawn(last: number, climbs: Climb[]): number[] {
    const stride = Math.max(1, Math.ceil(last / MAX_DRAWN))
    const indices = new Set([0, last, ...climbs.flatMap(c => [c.from, c.to])])
    for (let i = stride; i < last; i += stride) indices.add(i)
    return [...indices].sort((a, b) => a - b)
}

/** The elevation profile as a mountain panorama: the route is the road on the ridge, a rider marks the position. */
export default function RouteHero({
    analysis,
    typeId,
    height,
    position,
    onPosition,
    placeNames,
    warnings,
    selectedWarningId,
    onSelectWarning,
}: Props) {
    const [box, width] = useWidth<HTMLDivElement>()
    const { profile, climbs, times } = analysis
    const { elevation: e, step } = profile
    const last = e.length - 1
    const [playing, setPlaying] = useState(false)
    const [localWarningId, setLocalWarningId] = useState<string | null>(null)
    const pinnedWarningId = selectedWarningId !== undefined ? selectedWarningId : localWarningId
    const setPinnedWarningId = (id: string | null) => {
        setLocalWarningId(id)
        onSelectWarning?.(id)
    }

    const scene = useMemo(() => {
        const [low, top] = minMax(e)
        // a flat route should look flat, so at least 250 m fill the height
        const span = Math.max(250, top - low)
        const pad = width < 600 ? 14 : 28
        const ground = height * 0.8
        // the small version keeps the rider clear of the play button
        const left = height < 200 ? 72 : pad
        const x = (i: number) => left + (i / last) * (width - left - pad)
        const y = (v: number) => ground - ((v - low) / span) * height * 0.48
        const indices = drawn(last, climbs)
        const path = (list: number[]) => list.map(i => `${x(i).toFixed(1)} ${y(e[i]).toFixed(1)}`).join('L')
        const ridge = (lift: number, scale: number, shift: number) => {
            const n = 60
            const at = (k: number) => e[Math.round(((((k / n + shift) % 1) + 1) % 1) * last)]
            const points = Array.from(
                { length: n + 1 },
                (_, k) =>
                    `${((k / n) * width).toFixed(1)} ${(height * lift - ((at(k) - low) / span) * height * scale - Math.sin(k * 0.9) * 5).toFixed(1)}`,
            )
            return `M0 ${height}L${points.join('L')}L${width} ${height}Z`
        }
        return {
            x,
            y,
            pad,
            left,
            road: path(indices),
            climbRoads: climbs.map(c => path(indices.filter(i => i >= c.from && i <= c.to))),
            back: ridge(0.56, 0.3, 0.37),
            middle: ridge(0.68, 0.28, 0.71),
            peak: e.indexOf(top),
            top,
        }
    }, [e, climbs, last, width, height])

    useEffect(() => {
        if (!playing) return
        let frame = 0
        let index = position === null || position >= last ? 0 : position
        let before = performance.now()
        const tick = (now: number) => {
            index += ((now - before) / 14_000) * last
            before = now
            if (index >= last) {
                onPosition(last)
                setPlaying(false)
                return
            }
            onPosition(Math.round(index))
            frame = requestAnimationFrame(tick)
        }
        frame = requestAnimationFrame(tick)
        return () => cancelAnimationFrame(frame)
        // the position moves while playing and must not restart the animation
    }, [playing, last])

    const at = Math.min(position ?? 0, last)
    const { x, y } = scene
    const grade = gradeAt(profile, at)
    const activeClimb = climbs.find(c => at >= c.from && at <= c.to)
    const activeClimbName =
        activeClimb && placeNames ? placeNames[placeKey(profile.position[activeClimb.to])] : undefined
    const readout = [
        activeClimbName,
        `km ${dec((at * step) / 1000)}`,
        `${int(e[at])} m`,
        `${dec(grade)} %`,
        `nach ${duration(times[at])}`,
    ].filter((v): v is string => !!v)

    // the rider leans with the road as drawn, not with a few metres of it
    const lean = Math.max(3, Math.round(last / 200))
    const angle = Math.max(
        -32,
        Math.min(
            32,
            (Math.atan2(
                y(e[Math.min(last, at + lean)]) - y(e[Math.max(0, at - lean)]),
                x(Math.min(last, at + lean)) - x(Math.max(0, at - lean)),
            ) *
                180) /
                Math.PI,
        ),
    )
    const small = height < 200
    const [day, night] = rideType(typeId).sky

    const warningMarkers = useMemo(() => {
        if (!warnings?.length || width <= 0) return []
        const r = small ? 8 : 11
        const stem = small ? 16 : 24
        const maxY = height - (small ? 24 : 34)
        const placed: { mx: number; badgeY: number }[] = []
        return warnings.map(w => {
            const idx = Math.min(last, Math.max(0, w.at ?? nearestProfileIndex(w.point, profile.position)))
            const mx = x(idx)
            const my = y(e[idx])
            let badgeY = Math.min(maxY, my + stem)
            for (const p of placed) {
                if (Math.abs(p.mx - mx) < r * 2.2 && Math.abs(p.badgeY - badgeY) < r * 2.2) {
                    badgeY = Math.min(maxY, p.badgeY + r * 2.3)
                }
            }
            placed.push({ mx, badgeY })
            return { warning: w, at: idx, mx, my, badgeY }
        })
    }, [warnings, width, small, height, last, profile.position, x, y, e])

    const activeWarning = useMemo(() => {
        if (!warningMarkers.length) return null
        if (pinnedWarningId) {
            const pinned = warningMarkers.find(m => m.warning.id === pinnedWarningId)
            if (pinned) return pinned
        }
        if (position === null) return null
        const px = x(at)
        let closest: (typeof warningMarkers)[number] | null = null
        let best = 18
        for (const m of warningMarkers) {
            const d = Math.abs(m.mx - px)
            if (d <= best) {
                best = d
                closest = m
            }
        }
        return closest
    }, [warningMarkers, pinnedWarningId, position, at, x])

    const follow = (ev: PointerEvent) => {
        if (playing) return
        const offset = ev.clientX - ev.currentTarget.getBoundingClientRect().left
        const t = (offset - scene.left) / (width - scene.left - scene.pad)
        onPosition(Math.round(Math.min(1, Math.max(0, t)) * last))
    }

    // Only label major climbs on the tall panorama, skipping overlapping labels to keep the sky uncluttered
    const climbLabels = useMemo(() => {
        if (small || !placeNames || width <= 0) return new Map<number, string>()
        const maxGain = climbs.reduce((m, c) => Math.max(m, c.gain), 0)
        const threshold = maxGain >= MAJOR_CLIMB_GAIN_M ? MAJOR_CLIMB_GAIN_M : Math.max(80, maxGain)
        const ranked = climbs
            .map((c, i) => ({ c, i, name: placeNames[placeKey(profile.position[c.to])] ?? '' }))
            .filter(item => item.name && item.c.gain >= threshold)
            .sort((a, b) => b.c.gain - a.c.gain)
        const placed: number[] = []
        const labels = new Map<number, string>()
        for (const item of ranked) {
            const cx = x(item.c.to)
            if (cx < scene.left + 44 || cx > width - scene.pad - 44) continue
            if (placed.some(px => Math.abs(px - cx) < 110)) continue
            placed.push(cx)
            labels.set(item.i, item.name)
        }
        return labels
    }, [small, placeNames, width, climbs, profile.position, x, scene.left, scene.pad])

    const startPos = profile.position[0]
    const endPos = profile.position[last]
    const endName =
        placeNames && startPos && endPos && metres(startPos, endPos) > 400 ? placeNames[placeKey(endPos)] : undefined

    return (
        <div
            ref={box}
            className={`hero ${small ? 'hero-small' : ''}`}
            style={{ height, '--sky': `light-dark(${day}, ${night})` } as React.CSSProperties}
        >
            {width > 0 && (
                <svg
                    width={width}
                    height={height}
                    role="slider"
                    tabIndex={0}
                    aria-label="Höhenprofil, mit den Pfeiltasten abfahren"
                    aria-valuemin={0}
                    aria-valuemax={last}
                    aria-valuenow={at}
                    aria-valuetext={readout.join(', ')}
                    onPointerMove={follow}
                    onPointerDown={ev => {
                        if (pinnedWarningId) setPinnedWarningId(null)
                        follow(ev)
                    }}
                    onPointerLeave={() => !playing && !pinnedWarningId && onPosition(null)}
                    onKeyDown={ev => {
                        if (ev.key === 'Escape' && pinnedWarningId) {
                            setPinnedWarningId(null)
                            return
                        }
                        const jump = { ArrowRight: 1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[ev.key]
                        const next =
                            ev.key === 'Home'
                                ? 0
                                : ev.key === 'End'
                                  ? last
                                  : jump
                                    ? at + jump * Math.ceil(last / 100)
                                    : null
                        if (next === null) return
                        ev.preventDefault()
                        onPosition(Math.min(last, Math.max(0, next)))
                    }}
                >
                    <path d={scene.back} fill="var(--ridge-1)" />
                    <path d={scene.middle} fill="var(--ridge-2)" />
                    <path
                        d={`M0 ${height}L0 ${y(e[0])}L${scene.road}L${width} ${y(e[last])}L${width} ${height}Z`}
                        fill="var(--deep)"
                    />
                    <path d={`M${scene.road}`} className="hero-road" />
                    {climbs.map((c, i) => (
                        <path key={c.from} className="hero-climb" d={`M${scene.climbRoads[i]}`} />
                    ))}
                    {climbs.map((c, i) => {
                        const label = climbLabels.get(i)
                        const cy = y(e[c.to]) - 20
                        return (
                            <g key={c.from} className="hero-badge" transform={`translate(${x(c.to)} ${cy})`}>
                                {label && (
                                    <text className="hero-climb-name" y={cy > 48 ? -18 : 26}>
                                        {label}
                                    </text>
                                )}
                                <circle r="11" />
                                <text y="5">{i + 1}</text>
                            </g>
                        )
                    })}
                    {warningMarkers.map(m => {
                        const isActive = activeWarning?.warning.id === m.warning.id
                        const r = small ? 8 : 11
                        return (
                            <g
                                key={m.warning.id}
                                className={`hero-warning hero-warning-${m.warning.severity} ${isActive ? 'active' : ''}`}
                                aria-hidden="true"
                            >
                                <line
                                    className="hero-warning-stem"
                                    x1={m.mx}
                                    y1={m.my + 3}
                                    x2={m.mx}
                                    y2={m.badgeY - r}
                                />
                                <circle className="hero-warning-dot" cx={m.mx} cy={m.my} r={small ? 3.5 : 4.5} />
                                {isActive && <circle className="hero-warning-halo" cx={m.mx} cy={m.badgeY} r={r + 5} />}
                                <circle className="hero-warning-pin" cx={m.mx} cy={m.badgeY} r={r} />
                                <text className="hero-warning-glyph" x={m.mx} y={m.badgeY + (small ? 4 : 5)}>
                                    !
                                </text>
                            </g>
                        )
                    })}
                    {!climbs.length && Math.abs(x(scene.peak) - x(at)) > 60 && (
                        <text
                            className="hero-peak"
                            x={Math.min(width - 40, Math.max(40, x(scene.peak)))}
                            y={y(scene.top) - 12}
                        >
                            {int(scene.top)} m
                        </text>
                    )}
                    <text className="hero-label" x={scene.left} y={height - 10}>
                        Start {int(e[0])} m
                    </text>
                    <text className="hero-label" x={width - scene.pad} y={height - 10} textAnchor="end">
                        {endName ? `${endName} · ${km(last * step)}` : km(last * step)}
                    </text>
                    {position !== null && (
                        <line className="hero-line" x1={x(at)} x2={x(at)} y1={y(e[at])} y2={height - 28} />
                    )}
                    <g
                        className="hero-rider"
                        transform={`translate(${Math.max(26, Math.min(width - 26, x(at)))} ${y(e[at]) - 3}) rotate(${angle}) scale(${small ? 0.72 : 1})`}
                    >
                        <circle cx="-13" cy="-9" r="9" />
                        <circle cx="14" cy="-9" r="9" />
                        <path d="M-13-9-5-24H10L14-9M-5-24 1-9H-13M1-9 10-24M-7-28H-3M10-24 12-29 17-28" />
                        <path d="M-5-30 3-45 13-30M3-45 5-36" strokeWidth="5" />
                        <circle cx="8" cy="-52" r="5" className="helmet" />
                    </g>
                </svg>
            )}
            {width > 0 && warningMarkers.length > 0 && (
                <div className="hero-warning-layer">
                    {warningMarkers.map(m => {
                        const isPinned = pinnedWarningId === m.warning.id
                        return (
                            <button
                                key={m.warning.id}
                                type="button"
                                className="hero-warning-hit"
                                style={{ left: m.mx, top: m.badgeY }}
                                aria-label={`Hinweis bei km ${dec((m.at * step) / 1000)}: ${m.warning.title}`}
                                aria-pressed={isPinned}
                                title={`${m.warning.title} — ${m.warning.detail}`}
                                onClick={() => {
                                    setPinnedWarningId(isPinned ? null : m.warning.id)
                                    onPosition(m.at)
                                }}
                            />
                        )
                    })}
                </div>
            )}
            <div className="hero-bar">
                <button
                    className="hero-play"
                    onClick={() => setPlaying(!playing)}
                    aria-label={playing ? 'Anhalten' : 'Strecke abfahren'}
                    title={playing ? 'Anhalten' : 'Strecke abfahren'}
                >
                    {playing ? <Pause size={18} /> : <Play size={18} />}
                </button>
                {position !== null && (
                    <p className="hero-readout" aria-hidden="true">
                        {readout.map((r, i) => (
                            <span key={i}>{r}</span>
                        ))}
                        {small && activeWarning && (
                            <span className={`hero-readout-alert sev-${activeWarning.warning.severity}`}>
                                <AlertTriangle size={14} aria-hidden="true" />
                                {activeWarning.warning.title}
                            </span>
                        )}
                    </p>
                )}
            </div>
            {!small && activeWarning && width > 0 && (
                <div
                    className={`hero-warning-tip warning-${activeWarning.warning.severity}`}
                    role="status"
                    style={{
                        left: Math.max(160, Math.min(width - 160, activeWarning.mx)),
                        top:
                            activeWarning.badgeY < height - 122
                                ? activeWarning.badgeY + 18
                                : Math.max(58, activeWarning.my - 102),
                    }}
                >
                    <AlertTriangle size={16} aria-hidden="true" />
                    <div className="hero-warning-tip-body">
                        <b>{activeWarning.warning.title}</b>
                        <span>{activeWarning.warning.detail}</span>
                        <span className="hero-warning-tip-meta">
                            km {dec((activeWarning.at * step) / 1000)} · {int(e[activeWarning.at])} m ·{' '}
                            {activeWarning.warning.source === 'tomtom'
                                ? 'TomTom Live'
                                : activeWarning.warning.source === 'osm'
                                  ? 'OSM'
                                  : 'Open-Meteo'}
                        </span>
                    </div>
                    {pinnedWarningId === activeWarning.warning.id && (
                        <button
                            type="button"
                            className="hero-warning-tip-close"
                            onClick={() => setPinnedWarningId(null)}
                            aria-label="Hinweis schließen"
                        >
                            <X size={15} />
                        </button>
                    )}
                </div>
            )}
        </div>
    )
}
