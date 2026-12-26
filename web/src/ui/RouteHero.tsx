import { Pause, Play } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { dec, duration, int, km } from '../lib/format'
import { placeKey } from '../lib/places'
import { buildProfile, findClimbs, minMax, rideTimes, type Climb, type Profile, type Rider, type WindConditions } from '../lib/profile'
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
        return { profile, climbs: findClimbs(profile) }
    }, [route])
    return useMemo(() => {
        if (!terrain) return null
        const type = rideType(typeId)
        return { ...terrain, times: rideTimes(terrain.profile, rider, type.effort, type.crr, wind) }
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
}

const MAJOR_CLIMB_GAIN_M = 120

/** The elevation profile as a mountain panorama: the route is the road on the ridge, a rider marks the position. */
export default function RouteHero({ analysis, typeId, height, position, onPosition, placeNames }: Props) {
    const [box, width] = useWidth<HTMLDivElement>()
    const { profile, climbs, times } = analysis
    const { elevation: e, step } = profile
    const last = e.length - 1
    const [playing, setPlaying] = useState(false)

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
        const path = (f: (i: number) => number) =>
            e.map((_, i) => `${x(i).toFixed(1)} ${f(i).toFixed(1)}`).join('L')
        const ridge = (lift: number, scale: number, shift: number) => {
            const n = 60
            const at = (k: number) => e[Math.round((((k / n + shift) % 1) + 1) % 1 * last)]
            const points = Array.from(
                { length: n + 1 },
                (_, k) => `${((k / n) * width).toFixed(1)} ${(height * lift - ((at(k) - low) / span) * height * scale - Math.sin(k * 0.9) * 5).toFixed(1)}`,
            )
            return `M0 ${height}L${points.join('L')}L${width} ${height}Z`
        }
        return {
            x,
            y,
            pad,
            left,
            road: path(i => y(e[i])),
            back: ridge(0.56, 0.3, 0.37),
            middle: ridge(0.68, 0.28, 0.71),
            peak: e.indexOf(top),
            top,
        }
    }, [e, last, width, height])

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

    const follow = (ev: PointerEvent) => {
        if (playing) return
        const offset = ev.clientX - ev.currentTarget.getBoundingClientRect().left
        const t = (offset - scene.left) / (width - scene.left - scene.pad)
        onPosition(Math.round(Math.min(1, Math.max(0, t)) * last))
    }

    const at = Math.min(position ?? 0, last)
    const { x, y } = scene
    const grade = gradeAt(profile, at)
    const activeClimb = climbs.find(c => at >= c.from && at <= c.to)
    const activeClimbName = activeClimb && placeNames ? placeNames[placeKey(profile.position[activeClimb.to])] : undefined
    const readout = [
        activeClimbName,
        `km ${dec((at * step) / 1000)}`,
        `${int(e[at])} m`,
        `${dec(grade)} %`,
        `nach ${duration(times[at])}`,
    ].filter((v): v is string => !!v)

    const angle = Math.max(
        -32,
        Math.min(32, (Math.atan2(y(e[Math.min(last, at + 3)]) - y(e[Math.max(0, at - 3)]), x(Math.min(last, at + 3)) - x(Math.max(0, at - 3))) * 180) / Math.PI),
    )
    const small = height < 200
    const [day, night] = rideType(typeId).sky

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
                    onPointerDown={follow}
                    onPointerLeave={() => !playing && onPosition(null)}
                    onKeyDown={ev => {
                        const jump = { ArrowRight: 1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[ev.key]
                        const next = ev.key === 'Home' ? 0 : ev.key === 'End' ? last : jump ? at + jump * Math.ceil(last / 100) : null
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
                    {climbs.map(c => (
                        <path
                            key={c.from}
                            className="hero-climb"
                            d={`M${e.slice(c.from, c.to + 1).map((v, k) => `${x(c.from + k).toFixed(1)} ${y(v).toFixed(1)}`).join('L')}`}
                        />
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
                    {!climbs.length && Math.abs(x(scene.peak) - x(at)) > 60 && (
                        <text className="hero-peak" x={Math.min(width - 40, Math.max(40, x(scene.peak)))} y={y(scene.top) - 12}>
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
                    </p>
                )}
            </div>
        </div>
    )
}
