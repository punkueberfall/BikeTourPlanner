import { ArrowLeft, Pencil } from 'lucide-react'
import { useState } from 'react'
import { dec, duration, hm, int, km, percent } from '../lib/format'
import { rideType } from '../lib/rideTypes'
import type { Route } from '../lib/routing'
import type { Settings } from '../lib/store'
import { ExportButtons, SurfaceBar, TrackShape, type Notify } from './bits'
import RouteHero, { useAnalysis, useWidth } from './RouteHero'

interface Props {
    name: string
    typeId: string
    route: Route
    back: string
    settings: Settings
    onSettings: (patch: Partial<Settings>) => void
    /** only for saved tours: load it into the planner */
    onEdit?: () => void
    notify: Notify
}

const COUNT = ['', 'Ein Anstieg', 'Zwei Anstiege', 'Drei Anstiege', 'Vier Anstiege', 'Fünf Anstiege', 'Sechs Anstiege']

export default function RouteDetail({ name, typeId, route, back, settings, onSettings, onEdit, notify }: Props) {
    const type = rideType(typeId)
    // the slider answers "what if", so it does not touch the saved FTP until the user says so
    const [ftp, setFtp] = useState(settings.ftp)
    const analysis = useAnalysis(route, typeId, { ftp, weight: settings.weight })!
    const [position, setPosition] = useState<number | null>(null)
    const [mapBox, mapWidth] = useWidth<HTMLDivElement>()
    const { profile, climbs, times } = analysis
    const total = times[times.length - 1]
    const last = times.length - 1
    const top = Math.max(...profile.elevation)
    const height = window.innerWidth < 700 ? 280 : 380

    return (
        <main className="detail" style={{ '--sky': `light-dark(${type.sky[0]}, ${type.sky[1]})` } as React.CSSProperties}>
            <header className="detail-head">
                <div className="wrap">
                    <a href={back}>
                        <ArrowLeft size={18} /> Zurück
                    </a>
                    <h1>{name}</h1>
                    <p>
                        {type.name}. {type.hint}.
                    </p>
                </div>
            </header>
            <RouteHero analysis={analysis} typeId={typeId} height={height} position={position} onPosition={setPosition} />
            <div className="band">
                <dl className="wrap figures large">
                    <div>
                        <dd>{km(route.distance)}</dd>
                        <dt>höchster Punkt {int(top)} m</dt>
                    </div>
                    <div>
                        <dd>{hm(route.ascend)}</dd>
                        <dt>bergauf, {hm(route.descend)} bergab</dt>
                    </div>
                    <div>
                        <dd>{duration(total)}</dd>
                        <dt>geschätzt mit {ftp} W FTP, ohne Pausen</dt>
                    </div>
                    <div>
                        <dd>{dec(total ? route.distance / 1000 / (total / 3600) : 0)} km/h</dd>
                        <dt>im Schnitt</dt>
                    </div>
                </dl>
            </div>

            <section className="deep">
                <div className="wrap climbs">
                    <div ref={mapBox} className="ground">
                        {mapWidth > 0 && (
                            <TrackShape
                                points={profile.position}
                                width={mapWidth}
                                height={Math.min(480, mapWidth * 0.9)}
                                parts={climbs}
                                rider={position}
                            />
                        )}
                    </div>
                    <div>
                        <h2>{climbs.length ? `${COUNT[climbs.length] ?? `${climbs.length} Anstiege`}, die zählen` : 'Rollen statt klettern'}</h2>
                        <div className="power">
                            <label htmlFor="ftp">{ftp} W</label>
                            <input id="ftp" type="range" min={120} max={420} value={ftp} onChange={e => setFtp(Number(e.target.value))} />
                            <label className="weight">
                                Gewicht
                                <input
                                    type="number"
                                    min={40}
                                    max={160}
                                    step={0.5}
                                    defaultValue={settings.weight}
                                    onChange={e => {
                                        const weight = Number(e.target.value)
                                        if (weight >= 40 && weight <= 160) onSettings({ weight })
                                    }}
                                />
                                kg
                            </label>
                        </div>
                        <p>
                            FTP verschieben und sehen, was sie auf der Strecke bringt.{' '}
                            {ftp !== settings.ftp && (
                                <button className="link" onClick={() => onSettings({ ftp })}>
                                    {ftp} W als meine FTP speichern
                                </button>
                            )}
                        </p>
                        <ol className="climb-list">
                            {climbs.map((c, i) => {
                                const seconds = times[c.to] - times[c.from]
                                return (
                                    <li key={c.from}>
                                        <button onPointerEnter={() => setPosition(c.from)} onFocus={() => setPosition(c.from)} onClick={() => setPosition(c.to)}>
                                            <span>
                                                <b>
                                                    Anstieg {i + 1}, ab km {dec((c.from * profile.step) / 1000)}
                                                </b>
                                                <span>
                                                    {km(c.length)}, {hm(c.gain)}, {dec(c.grade)} %, oben auf {int(profile.elevation[c.to])} m
                                                </span>
                                            </span>
                                            <span className="where" aria-hidden="true">
                                                <i style={{ left: percentOf(c.from, last), width: percentOf(c.to - c.from, last) }} />
                                            </span>
                                            <span className="num">{duration(seconds)}</span>
                                        </button>
                                    </li>
                                )
                            })}
                        </ol>
                        {!climbs.length && <p>Kein Anstieg über 50 Höhenmeter mit mindestens 3 % im Schnitt.</p>}
                    </div>
                </div>
            </section>

            <section className="wrap foot">
                {Object.keys(route.surface).length > 0 && (
                    <div>
                        <h2>Untergrund</h2>
                        <SurfaceBar surface={route.surface} />
                        {route.facts && (
                            <p className="dim">
                                {route.facts.cycleway !== undefined && `${percent(route.facts.cycleway)} Radweg, `}
                                {percent(route.facts.network)} auf ausgeschilderten Radrouten, {percent(route.facts.busy)} auf
                                Landes- und Bundesstraßen.
                            </p>
                        )}
                    </div>
                )}
                <div>
                    <h2>Mitnehmen</h2>
                    <ExportButtons name={name} route={route} notify={notify} />
                    {onEdit && (
                        <button className="button" onClick={onEdit}>
                            <Pencil size={18} /> Im Planer bearbeiten
                        </button>
                    )}
                    <p className="dim">
                        Komoot und Garmin nehmen Strecken nur als Datei an. Die App lädt sie und öffnet die passende Importseite.
                    </p>
                </div>
            </section>
        </main>
    )
}

const percentOf = (part: number, whole: number) => `${(part / whole) * 100}%`
