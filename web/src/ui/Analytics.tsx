import { ChevronDown } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { date, duration, hm, int, km } from '../lib/format'
import { localDate } from '../lib/gpx'
import { rideType } from '../lib/rideTypes'
import {
    byMonth,
    byType,
    ridesOf,
    runningTotal,
    surfaceMix,
    totals,
    yearsOf,
    type Metric,
    type Ride,
} from '../lib/stats'
import type { Settings, Tour } from '../lib/store'
import { SurfaceBar } from './bits'
import { useWidth } from './RouteHero'

const MONTHS = ['Jän', 'Feb', 'März', 'Apr', 'Mai', 'Juni', 'Juli', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez']
const show = (metric: Metric, v: number) => (metric === 'distance' ? km(v) : hm(v))

export default function Analytics({ tours, settings }: { tours: Tour[]; settings: Settings }) {
    const { ftp, weight } = settings
    const rides = useMemo(() => ridesOf(tours, { ftp, weight }), [tours, ftp, weight])
    const years = yearsOf(rides)
    const [chosen, setChosen] = useState<number | null>(null)
    const [metric, setMetric] = useState<Metric>('distance')
    const year = chosen && years.includes(chosen) ? chosen : years[0]

    if (!rides.length)
        return (
            <main className="page wrap">
                <h1>Statistik</h1>
                <div className="empty">
                    <p>Noch keine Fahrt eingetragen.</p>
                    <p className="dim">
                        Markiere eine gespeicherte Tour als gefahren oder lade aufgezeichnete GPX-Dateien. Dann siehst
                        du hier Kilometer, Höhenmeter und deine Rekorde.
                    </p>
                    <a className="button primary" href="#/touren">
                        Zu meinen Touren
                    </a>
                </div>
                {tours.length > 0 && <Landscape tours={tours} />}
            </main>
        )

    const own = rides.filter(r => r.date.startsWith(`${year}-`))
    const sum = totals(own)
    const months = byMonth(own)
    const types = byType(own)
    const longest = own.reduce((a, b) => (b.distance > a.distance ? b : a))
    const highest = own.reduce((a, b) => (b.ascend > a.ascend ? b : a))

    return (
        <main className="stats">
            <YearClimb rides={rides} year={year} metric={metric}>
                <h1>{year === new Date().getFullYear() ? 'Dein Radjahr bis heute' : `Dein Radjahr ${year}`}</h1>
                <div className="filters">
                    <span className="select-wrap year-select">
                        <select aria-label="Jahr" value={year} onChange={e => setChosen(Number(e.target.value))}>
                            {years.map(y => (
                                <option key={y}>{y}</option>
                            ))}
                        </select>
                        <ChevronDown size={16} className="select-chevron" aria-hidden="true" />
                    </span>
                    <div className="tabs" role="group" aria-label="Messwert">
                        <button aria-pressed={metric === 'distance'} onClick={() => setMetric('distance')}>
                            Kilometer
                        </button>
                        <button aria-pressed={metric === 'ascend'} onClick={() => setMetric('ascend')}>
                            Höhenmeter
                        </button>
                    </div>
                </div>
            </YearClimb>
            <div className="band">
                <dl className="wrap figures large">
                    <div>
                        <dd>{km(sum.distance)}</dd>
                        <dt>gefahren</dt>
                    </div>
                    <div>
                        <dd>{hm(sum.ascend)}</dd>
                        <dt>bergauf</dt>
                    </div>
                    <div>
                        <dd>{int(sum.rides)}</dd>
                        <dt>{sum.rides === 1 ? 'Fahrt' : 'Fahrten'}</dt>
                    </div>
                    <div>
                        <dd>{duration(sum.seconds)}</dd>
                        <dt>Fahrzeit, geschätzt</dt>
                    </div>
                </dl>
            </div>

            <div className="wrap charts">
                <section className="chart wide">
                    <h2>{metric === 'distance' ? 'Kilometer' : 'Höhenmeter'} pro Monat</h2>
                    <Columns
                        values={months.map((m, i) => ({
                            label: MONTHS[i],
                            value: m[metric],
                            note: `${MONTHS[i]}: ${show(metric, m[metric])}, ${m.rides} ${m.rides === 1 ? 'Fahrt' : 'Fahrten'}`,
                        }))}
                        metric={metric}
                    />
                    <details>
                        <summary>Als Tabelle</summary>
                        <div className="scroll">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Monat</th>
                                        <th>Fahrten</th>
                                        <th>Kilometer</th>
                                        <th>Höhenmeter</th>
                                        <th>Fahrzeit</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {months.map((m, i) => (
                                        <tr key={i}>
                                            <td>{MONTHS[i]}</td>
                                            <td>{m.rides}</td>
                                            <td>{km(m.distance)}</td>
                                            <td>{hm(m.ascend)}</td>
                                            <td>{duration(m.seconds)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </details>
                </section>

                <section className="chart">
                    <h2>Was du fährst</h2>
                    <ul className="hbars">
                        {types.map(t => (
                            <li key={t.typeId}>
                                <span>{rideType(t.typeId).name}</span>
                                <span className="hbar">
                                    <i
                                        style={{
                                            width: `${(t.totals[metric] / Math.max(1, ...types.map(x => x.totals[metric]))) * 100}%`,
                                        }}
                                    />
                                </span>
                                <span>{show(metric, t.totals[metric])}</span>
                            </li>
                        ))}
                    </ul>
                </section>

                <section className="chart">
                    <h2>Worauf du fährst</h2>
                    <SurfaceBar surface={surfaceMix(own)} />
                    <h2>Rekorde {year}</h2>
                    <ul className="records">
                        <Record name="Längste Fahrt" value={km(longest.distance)} ride={longest} />
                        <Record name="Meiste Höhenmeter" value={hm(highest.ascend)} ride={highest} />
                    </ul>
                </section>

                <Landscape tours={tours} />
            </div>
        </main>
    )
}

function Record({ name, value, ride }: { name: string; value: string; ride: Ride }) {
    return (
        <li>
            <a href={`#/tour/${ride.tour.id}`}>
                <b>{value}</b>
                <span>
                    {name}: {ride.tour.name}, {date(ride.date)}
                </span>
            </a>
        </li>
    )
}

/** Clean axis step so that three to five lines fit. */
export function axisStep(max: number): number {
    const raw = max / 4
    const power = 10 ** Math.floor(Math.log10(Math.max(raw, 1)))
    return ([1, 2, 2.5, 5, 10].find(f => f * power >= raw) ?? 10) * power
}

const axisLabel = (metric: Metric, v: number) => int(metric === 'distance' ? v / 1000 : v)

/** The running total of the year as a mountain; last year stands behind it. */
function YearClimb({
    rides,
    year,
    metric,
    children,
}: {
    rides: Ride[]
    year: number
    metric: Metric
    children: ReactNode
}) {
    const [box, width] = useWidth<HTMLDivElement>()
    const [hover, setHover] = useState<number | null>(null)
    const height = width < 700 ? 240 : 320
    const today = localDate(new Date())
    const { now, before, hadBefore, max, step } = useMemo(() => {
        const cur = runningTotal(rides, year, metric, today)
        const prev = runningTotal(rides, year - 1, metric, today)
        const peak = Math.max(cur[cur.length - 1], prev[prev.length - 1], 1)
        return { now: cur, before: prev, hadBefore: prev[prev.length - 1] > 0, max: peak, step: axisStep(peak) }
    }, [rides, year, metric, today])
    const pad = width < 700 ? 16 : Math.max(28, (width - 1200) / 2)
    const x = (d: number) => pad + (d / 365) * (width - 2 * pad)
    const y = (v: number) => height - 34 - (v / max) * (height - 90)
    const area = (a: number[]) =>
        `M${x(0)} ${height}L${a.map((v, d) => `${x(d).toFixed(1)} ${y(v).toFixed(1)}`).join('L')}L${x(a.length - 1)} ${height}Z`
    const line = (a: number[]) => `M${a.map((v, d) => `${x(d).toFixed(1)} ${y(v).toFixed(1)}`).join('L')}`
    const at = hover === null ? null : Math.min(364, Math.max(0, hover))
    const label = (d: number) => {
        const t = new Date(Date.UTC(year, 0, 1 + d))
        return `${t.getUTCDate()}.${t.getUTCMonth() + 1}.`
    }
    const read = (d: number) =>
        [
            label(d),
            d < now.length ? `${year}: ${show(metric, now[d])}` : null,
            hadBefore ? `${year - 1}: ${show(metric, before[Math.min(d, before.length - 1)])}` : null,
        ].filter(Boolean)

    return (
        <header className="year">
            <div className="wrap year-head">{children}</div>
            <div ref={box} style={{ height }} className="year-chart">
                {width > 0 && (
                    <svg
                        width={width}
                        height={height}
                        role="slider"
                        tabIndex={0}
                        aria-label={`Summe übers Jahr ${year}, mit den Pfeiltasten ablesen`}
                        aria-valuemin={0}
                        aria-valuemax={364}
                        aria-valuenow={at ?? now.length - 1}
                        aria-valuetext={read(at ?? now.length - 1).join(', ')}
                        onPointerMove={e =>
                            setHover(
                                Math.round(
                                    ((e.clientX - e.currentTarget.getBoundingClientRect().left - pad) /
                                        (width - 2 * pad)) *
                                        365,
                                ),
                            )
                        }
                        onPointerLeave={() => setHover(null)}
                        onKeyDown={e => {
                            const move = { ArrowRight: 7, ArrowLeft: -7 }[e.key]
                            if (!move) return
                            e.preventDefault()
                            setHover(Math.min(364, Math.max(0, (at ?? now.length - 1) + move)))
                        }}
                    >
                        {hadBefore && <path d={area(before)} fill="var(--ridge-2)" />}
                        <path d={area(now)} fill="var(--deep)" />
                        <rect y={height - 30} width={width} height="30" fill="var(--deep)" />
                        {Array.from({ length: Math.floor(max / step) }, (_, i) => (i + 1) * step).map(v => (
                            <g key={v} className="year-grid">
                                <line x1={pad} x2={width - pad} y1={y(v)} y2={y(v)} />
                                <text x={pad} y={y(v) - 5}>
                                    {axisLabel(metric, v)} {metric === 'distance' ? 'km' : 'Hm'}
                                </text>
                            </g>
                        ))}
                        {hadBefore && <path d={line(before)} className="year-before" />}
                        <path d={line(now)} className="hero-road" />
                        {MONTHS.map((m, i) => (
                            <text
                                key={m}
                                className="hero-label"
                                x={x(i * 30.42 + 15)}
                                y={height - 10}
                                textAnchor="middle"
                            >
                                {width < 700 ? m[0] : m}
                            </text>
                        ))}
                        <circle className="year-dot" cx={x(now.length - 1)} cy={y(now[now.length - 1])} r="7" />
                        {hadBefore && (
                            <text
                                className={`year-name ${now[now.length - 1] > before[before.length - 1] ? 'covered' : ''}`}
                                x={x(now.length - 1) - 14}
                                y={y(before[before.length - 1]) - 10}
                                textAnchor="end"
                            >
                                {year - 1}
                            </text>
                        )}
                        {at !== null && <line className="hero-line" x1={x(at)} x2={x(at)} y1={30} y2={height - 30} />}
                    </svg>
                )}
                {at !== null && (
                    <p className="hero-readout" aria-hidden="true">
                        {read(at).map(r => (
                            <span key={r}>{r}</span>
                        ))}
                    </p>
                )}
            </div>
        </header>
    )
}

function Columns({ values, metric }: { values: { label: string; value: number; note: string }[]; metric: Metric }) {
    const max = Math.max(...values.map(v => v.value), 1)
    const step = axisStep(max)
    const top = Math.ceil(max / step) * step
    const best = values.findIndex(v => v.value === max)
    const [active, setActive] = useState<number | null>(null)
    return (
        <>
            <div className="columns" onPointerLeave={() => setActive(null)}>
                {Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step).map(v => (
                    <div key={v} className="columns-grid" style={{ bottom: `${(v / top) * 100}%` }}>
                        <span>{axisLabel(metric, v)}</span>
                    </div>
                ))}
                {values.map((v, i) => (
                    <button
                        key={v.label}
                        className="column"
                        aria-label={v.note}
                        onPointerEnter={() => setActive(i)}
                        onFocus={() => setActive(i)}
                        onBlur={() => setActive(null)}
                    >
                        {i === best && (
                            <b style={{ bottom: `${(v.value / top) * 100}%` }}>{axisLabel(metric, v.value)}</b>
                        )}
                        <i style={{ height: `${(v.value / top) * 100}%` }} />
                    </button>
                ))}
            </div>
            <div className="columns-names" aria-hidden="true">
                {values.map(v => (
                    <span key={v.label}>{v.label}</span>
                ))}
            </div>
            <p className="chart-note">{active === null ? 'Fahr über einen Monat für Details.' : values[active].note}</p>
        </>
    )
}

/** Every saved tour by length and climbing; ridden ones filled, planned ones open. */
function Landscape({ tours }: { tours: Tour[] }) {
    const [box, width] = useWidth<HTMLDivElement>()
    const [active, setActive] = useState<Tour | null>(null)
    const height = 320
    const maxX = Math.max(...tours.map(t => t.route.distance)) * 1.08
    const maxY = Math.max(...tours.map(t => t.route.ascend), 100) * 1.12
    const [stepX, stepY] = [axisStep(maxX), axisStep(maxY)]
    const x = (v: number) => 48 + (v / maxX) * (width - 64)
    const y = (v: number) => height - 30 - (v / maxY) * (height - 46)
    const ticks = (max: number, step: number) =>
        Array.from({ length: Math.floor(max / step) }, (_, i) => (i + 1) * step)
    return (
        <section className="chart wide">
            <h2>Alle Touren nach Länge und Höhenmetern</h2>
            <ul className="legend">
                <li>
                    <i className="dot" /> gefahren
                </li>
                <li>
                    <i className="dot open" /> geplant
                </li>
            </ul>
            <div ref={box} style={{ height }}>
                {width > 0 && (
                    <svg width={width} height={height} className="scatter">
                        {ticks(maxY, stepY).map(v => (
                            <g key={v}>
                                <line x1={48} x2={width} y1={y(v)} y2={y(v)} />
                                <text x={42} y={y(v) + 5} textAnchor="end">
                                    {int(v)}
                                </text>
                            </g>
                        ))}
                        <line x1={48} x2={width} y1={y(0)} y2={y(0)} />
                        {ticks(maxX, stepX).map(v => (
                            <text key={v} x={x(v)} y={height - 8} textAnchor="middle">
                                {int(v / 1000)} km
                            </text>
                        ))}
                        {tours.map(t => (
                            <a
                                key={t.id}
                                href={`#/tour/${t.id}`}
                                aria-label={`${t.name}, ${km(t.route.distance)}, ${hm(t.route.ascend)}`}
                                onPointerEnter={() => setActive(t)}
                                onPointerLeave={() => setActive(null)}
                                onFocus={() => setActive(t)}
                                onBlur={() => setActive(null)}
                            >
                                <circle className="hit" cx={x(t.route.distance)} cy={y(t.route.ascend)} r="16" />
                                <circle
                                    className={t.rides.length ? 'dot' : 'dot open'}
                                    cx={x(t.route.distance)}
                                    cy={y(t.route.ascend)}
                                    r={active === t ? 8 : 6}
                                />
                            </a>
                        ))}
                    </svg>
                )}
            </div>
            <p className="chart-note">
                {active
                    ? `${active.name}: ${km(active.route.distance)}, ${hm(active.route.ascend)}`
                    : 'Ein Punkt ist eine Tour. Klick öffnet ihr Profil.'}
            </p>
        </section>
    )
}
