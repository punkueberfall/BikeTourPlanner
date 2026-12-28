import { Download, Share2 } from 'lucide-react'
import { useMemo } from 'react'
import { km, percent } from '../lib/format'
import { toGpx } from '../lib/gpx'
import { minMax } from '../lib/profile'
import type { Point3, Route } from '../lib/routing'

export type Notify = (text: string, action?: { label: string; run: () => void }) => void

export function LookupsToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
    return (
        <label className="lookups">
            <input type="checkbox" checked={on} onChange={e => onChange(e.target.checked)} />
            <span>
                Ortsnamen und Sperren automatisch abfragen
                <small>
                    Sendet Koordinaten an Photon, Open-Meteo, OpenStreetMap (Overpass) und, falls am NAS eingerichtet,
                    TomTom. Suche, Live-Wind und Kartenbilder sind davon nicht betroffen.
                </small>
            </span>
        </label>
    )
}

export function saveFile(name: string, content: string, type: string) {
    const url = URL.createObjectURL(new Blob([content], { type }))
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.click()
    // the download reads the blob after the click returns
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

const fileName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Strecke'

const TARGETS = [
    { name: 'Komoot', url: 'https://www.komoot.com/upload', where: 'Dort die Datei hochladen.' },
    {
        name: 'Garmin Connect',
        url: 'https://connect.garmin.com/modern/courses',
        where: 'Dort bei Strecken auf „Importieren“.',
    },
]

export function ExportButtons({ name, route, notify }: { name: string; route: Route; notify: Notify }) {
    const title = fileName(name)
    const download = () => saveFile(`${title}.gpx`, toGpx(name, route.coords, route.walking), 'application/gpx+xml')
    const file = () =>
        new File([toGpx(name, route.coords, route.walking)], `${title}.gpx`, { type: 'application/gpx+xml' })
    const canShare = useMemo(
        () => !!navigator.canShare?.({ files: [new File([''], 'x.gpx', { type: 'application/gpx+xml' })] }),
        [],
    )
    return (
        <div className="buttons">
            <button type="button" className="button" onClick={download}>
                <Download size={18} /> GPX
            </button>
            {canShare && (
                <button
                    type="button"
                    className="button"
                    onClick={() =>
                        navigator.share({ title: name, files: [file()] }).catch(e => {
                            if (e.name !== 'AbortError')
                                notify('Teilen hat nicht geklappt. Lade stattdessen die GPX-Datei.')
                        })
                    }
                >
                    <Share2 size={18} /> An App senden
                </button>
            )}
            {TARGETS.map(t => (
                <button
                    key={t.name}
                    type="button"
                    className="button"
                    onClick={() => {
                        // open first: the click only allows one popup, and the download needs none
                        window.open(t.url, '_blank', 'noopener')
                        download()
                        notify(`GPX geladen, ${t.name} ist offen. ${t.where}`)
                    }}
                >
                    {t.name}
                </button>
            ))}
        </div>
    )
}

export const SURFACES = [
    { key: 'paved', name: 'Asphalt und Pflaster', color: 'var(--series-1)' },
    { key: 'unpaved', name: 'Schotter und Naturweg', color: 'var(--series-2)' },
    { key: 'unknown', name: 'nicht erfasst', color: 'var(--series-none)' },
] as const

export function SurfaceBar({ surface }: { surface: Record<string, number> }) {
    const total = SURFACES.reduce((sum, s) => sum + (surface[s.key] ?? 0), 0)
    if (!total) return null
    const parts = SURFACES.map(s => ({ ...s, metres: surface[s.key] ?? 0 })).filter(s => s.metres / total >= 0.005)
    return (
        <div className="surface">
            <div className="surface-bar" aria-hidden="true">
                {parts.map(p => (
                    <i
                        key={p.key}
                        style={{ flexGrow: p.metres, background: p.color }}
                        title={`${p.name}: ${km(p.metres)}`}
                    />
                ))}
            </div>
            <ul>
                {parts.map(p => (
                    <li key={p.key}>
                        <i style={{ background: p.color }} />
                        <b>{percent(p.metres / total)}</b> {p.name}
                    </li>
                ))}
            </ul>
        </div>
    )
}

/** Small filled elevation profile. */
export function MiniProfile({ coords, color }: { coords: Point3[]; color?: string }) {
    const path = useMemo(() => {
        const every = Math.max(1, Math.floor(coords.length / 80))
        const e = coords.filter((_, i) => i % every === 0).map(c => c[2])
        const [low, high] = minMax(e)
        const span = Math.max(200, high - low)
        return `M0 34L${e.map((v, i) => `${((i / Math.max(1, e.length - 1)) * 100).toFixed(1)} ${(28 - ((v - low) / span) * 26).toFixed(1)}`).join('L')}L100 34Z`
    }, [coords])
    return (
        <svg className="mini" viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden="true">
            <path d={path} fill={color ?? 'var(--sky, var(--series-1))'} />
        </svg>
    )
}

export interface TrackPart {
    from: number
    to: number
}

/** Outline of the route on a plain ground, optionally with highlighted parts and a rider. */
export function TrackShape(props: {
    points: ArrayLike<number>[]
    width: number
    height: number
    parts?: TrackPart[]
    rider?: number | null
}) {
    const { points, width, height, parts = [], rider } = props
    const project = useMemo(() => {
        let west = Infinity
        let east = -Infinity
        let south = Infinity
        let north = -Infinity
        for (let i = 0; i < points.length; i++) {
            const x = points[i][0]
            const y = points[i][1]
            if (x < west) west = x
            if (x > east) east = x
            if (y < south) south = y
            if (y > north) north = y
        }
        const shrink = Math.cos((((south + north) / 2) * Math.PI) / 180)
        const pad = Math.min(width, height) * 0.12
        const scale = Math.min(
            (width - 2 * pad) / Math.max((east - west) * shrink, 1e-6),
            (height - 2 * pad) / Math.max(north - south, 1e-6),
        )
        return (p: ArrayLike<number>) =>
            [
                width / 2 + (p[0] - (west + east) / 2) * shrink * scale,
                height / 2 - (p[1] - (south + north) / 2) * scale,
            ] as const
    }, [points, width, height])
    const path = (list: ArrayLike<number>[]) =>
        `M${list
            .map(p =>
                project(p)
                    .map(v => v.toFixed(1))
                    .join(' '),
            )
            .join('L')}`
    const every = Math.max(1, Math.floor(points.length / 400))
    const start = project(points[0])
    const dot = rider == null ? null : project(points[Math.min(rider, points.length - 1)])
    return (
        <svg className="track" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
            <path
                className="track-line"
                d={path(points.filter((_, i) => i % every === 0 || i === points.length - 1))}
            />
            {parts.map(p => (
                <path key={p.from} className="track-climb" d={path(points.slice(p.from, p.to + 1))} />
            ))}
            {parts.map((p, i) => {
                const [x, y] = project(points[p.to])
                return (
                    <g key={p.from} className="track-badge" transform={`translate(${x} ${y})`}>
                        <circle r="12" />
                        <text y="5">{i + 1}</text>
                    </g>
                )
            })}
            <circle className="track-start" cx={start[0]} cy={start[1]} r={width < 200 ? 4 : 7} />
            {dot && <circle className="track-rider" cx={dot[0]} cy={dot[1]} r="7" />}
        </svg>
    )
}
