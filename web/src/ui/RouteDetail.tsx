import { AlertTriangle, ArrowLeft, ArrowLeftRight, Pencil, Wind } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { checkRouteClosures, NO_REPORT } from '../lib/closures'
import { dec, duration, hm, int, km, percent, walkingLabel } from '../lib/format'
import { placeKey, resolveRoutePlaces } from '../lib/places'
import { minMax, rideTimes } from '../lib/profile'
import { rideType } from '../lib/rideTypes'
import { metres, type Route } from '../lib/routing'
import { loadSyncToken, type Settings } from '../lib/store'
import { analyzeWind, fetchWind, formatHalfWind, windCompass, type LiveWeather } from '../lib/weather'
import { ExportButtons, LookupsToggle, SurfaceBar, TrackShape, type Notify } from './bits'
import RouteHero, { useAnalysis, useWidth } from './RouteHero'
import { useMediaQuery } from './useMediaQuery'

interface Props {
    name: string
    typeId: string
    route: Route
    back: string
    settings: Settings
    onSettings: (patch: Partial<Settings>) => void
    /** only for saved tours: load it into the planner */
    onEdit?: () => void
    /** reverse riding direction (e.g. from the live-wind return-leg suggestion) */
    onReverse?: () => void
    /** persist resolved climb/destination names on the tour or draft */
    onPlaceNames?: (names: Record<string, string>) => void
    notify: Notify
}

const COUNT = ['', 'Ein Anstieg', 'Zwei Anstiege', 'Drei Anstiege', 'Vier Anstiege', 'Fünf Anstiege', 'Sechs Anstiege']

export default function RouteDetail({
    name,
    typeId,
    route,
    back,
    settings,
    onSettings,
    onEdit,
    onReverse,
    onPlaceNames,
    notify,
}: Props) {
    const type = rideType(typeId)
    // the slider answers "what if", so it does not touch the saved FTP until the user says so
    const [ftp, setFtp] = useState(settings.ftp)
    const [weightText, setWeightText] = useState(String(settings.weight))
    useEffect(() => setWeightText(String(settings.weight)), [settings.weight])

    const [windOn, setWindOn] = useState(false)
    const [wind, setWind] = useState<LiveWeather | null>(null)
    const [windBusy, setWindBusy] = useState(false)

    const analysis = useAnalysis(route, typeId, { ftp, weight: settings.weight }, windOn && wind ? wind : undefined)!
    const [position, setPosition] = useState<number | null>(null)
    const heroWrap = useRef<HTMLDivElement>(null)
    const [mapBox, mapWidth] = useWidth<HTMLDivElement>()
    const narrow = useMediaQuery('(max-width: 699px)')
    const [placeNames, setPlaceNames] = useState<Record<string, string>>(() => route.placeNames ?? {})
    const [checked, setChecked] = useState<{ profile: typeof analysis.profile; report: typeof NO_REPORT } | null>(null)
    const { warnings, unchecked, tomtomEnabled } =
        settings.lookups && checked?.profile === analysis.profile ? checked.report : NO_REPORT
    const [selectedWarningId, setSelectedWarningId] = useState<string | null>(null)

    const { profile, climbs, times } = analysis
    const total = times[times.length - 1]
    const last = times.length - 1
    const [, top] = minMax(profile.elevation)
    const height = narrow ? 280 : 380

    const windSummary = useMemo(() => {
        if (!windOn || !wind) return null
        const stats = analyzeWind(profile, wind)
        const calmTotal = rideTimes(
            profile,
            { ftp, weight: settings.weight },
            type.effort,
            type.crr,
            undefined,
            route.walking,
        ).at(-1)!
        const deltaMin = Math.round((total - calmTotal) / 60)
        return { stats, deltaMin }
    }, [windOn, wind, profile, ftp, settings.weight, type.effort, type.crr, total, route.walking])

    // Resolve pass/summit names for major climbs & destination via keyless Photon (cached on tour)
    useEffect(() => {
        setPlaceNames(route.placeNames ?? {})
        if (!settings.lookups) return
        const controller = new AbortController()
        resolveRoutePlaces(profile, climbs, route.placeNames ?? {}, controller.signal).then(resolved => {
            if (controller.signal.aborted) return
            const prevKeys = Object.keys(route.placeNames ?? {})
            const nextKeys = Object.keys(resolved)
            setPlaceNames(resolved)
            if (nextKeys.length > prevKeys.length) onPlaceNames?.(resolved)
        })
        return () => controller.abort()
    }, [route, profile, climbs, settings.lookups])

    useEffect(() => {
        setChecked(null)
        setSelectedWarningId(null)
        if (!settings.lookups) return
        const controller = new AbortController()
        checkRouteClosures(profile, loadSyncToken(), controller.signal).then(report => {
            if (controller.signal.aborted) return
            setChecked({ profile, report })
        })
        return () => controller.abort()
    }, [profile, settings.lookups])

    const toggleWind = async () => {
        if (windOn) {
            setWindOn(false)
            return
        }
        if (wind) {
            setWindOn(true)
            return
        }
        setWindBusy(true)
        try {
            const mid = profile.position[Math.floor(profile.position.length / 2)] ?? profile.position[0]
            const live = await fetchWind(mid)
            setWind(live)
            setWindOn(true)
        } catch {
            notify('Live-Wind ist gerade nicht erreichbar.')
        } finally {
            setWindBusy(false)
        }
    }

    const startPos = profile.position[0]
    const endPos = profile.position[last]
    const destination = startPos && endPos && metres(startPos, endPos) > 400 ? placeNames[placeKey(endPos)] : undefined

    return (
        <main
            className="detail"
            style={{ '--sky': `light-dark(${type.sky[0]}, ${type.sky[1]})` } as React.CSSProperties}
        >
            <header className="detail-head">
                <div className="wrap">
                    <a href={back}>
                        <ArrowLeft size={18} /> Zurück
                    </a>
                    <h1>{name}</h1>
                    <p>
                        {type.name}. {type.hint}.{destination ? ` Ziel: ${destination}.` : ''}
                    </p>
                </div>
            </header>
            <div ref={heroWrap}>
                <RouteHero
                    analysis={analysis}
                    typeId={typeId}
                    height={height}
                    position={position}
                    onPosition={setPosition}
                    placeNames={placeNames}
                    warnings={warnings}
                    selectedWarningId={selectedWarningId}
                    onSelectWarning={setSelectedWarningId}
                />
            </div>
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
                        <dt>
                            {route.walking?.length ? walkingLabel(route.walking) + ' (4 km/h), ' : ''}geschätzt mit{' '}
                            {ftp} W FTP
                            {windOn && wind
                                ? `, ${int(wind.speedKmh)} km/h ${windCompass(wind.fromDeg)}`
                                : ', ohne Pausen'}
                        </dt>
                    </div>
                    <div>
                        <dd>{dec(total ? route.distance / 1000 / (total / 3600) : 0)} km/h</dd>
                        <dt>im Schnitt</dt>
                    </div>
                </dl>
            </div>
            {(!settings.lookups || warnings.length + unchecked.length > 0) && (
                <section className="warnings-band" aria-label="Sperren und Hinweise auf der Strecke">
                    <div className="wrap warnings-list">
                        {warnings.map(w => {
                            const active = selectedWarningId === w.id
                            return (
                                <button
                                    key={w.id}
                                    type="button"
                                    className={`warning-item warning-${w.severity} ${active ? 'active' : ''}`}
                                    aria-pressed={active}
                                    onClick={() => {
                                        if (w.at !== undefined) setPosition(w.at)
                                        setSelectedWarningId(active ? null : w.id)
                                        if (!active)
                                            heroWrap.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
                                    }}
                                    title="Im Höhenprofil anzeigen"
                                >
                                    <AlertTriangle size={18} aria-hidden="true" />
                                    <div>
                                        <b>{w.title}</b>
                                        <span>{w.detail}</span>
                                    </div>
                                    <span className="warning-meta">
                                        {w.at !== undefined && (
                                            <span className="warning-km">km {dec((w.at * profile.step) / 1000)}</span>
                                        )}
                                        <span className="warning-src">
                                            {w.source === 'tomtom'
                                                ? 'TomTom Live'
                                                : w.source === 'osm'
                                                  ? 'OSM'
                                                  : 'Open-Meteo'}
                                        </span>
                                    </span>
                                </button>
                            )
                        })}
                        {unchecked.length > 0 && (
                            <p className="warning-note" role="status">
                                Gerade nicht prüfbar: {unchecked.join(', ')}. Dort kann es trotzdem Hinweise geben.
                            </p>
                        )}
                        {!settings.lookups && (
                            <p className="warning-note" role="status">
                                Automatische Abfragen sind aus: Sperren, Baustellen und Schnee wurden nicht geprüft.
                            </p>
                        )}
                        {settings.lookups && !tomtomEnabled && (
                            <p className="warning-note">
                                Tipp: Mit optionalem <code>TOMTOM_API_KEY</code> am NAS werden zusätzlich tagesaktuelle
                                Live-Vollsperrungen geprüft.
                            </p>
                        )}
                    </div>
                </section>
            )}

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
                        <h2>
                            {climbs.length
                                ? `${COUNT[climbs.length] ?? `${climbs.length} Anstiege`}, die zählen`
                                : 'Rollen statt klettern'}
                        </h2>
                        <div className="power">
                            <label htmlFor="ftp">{ftp} W</label>
                            <input
                                id="ftp"
                                type="range"
                                min={120}
                                max={420}
                                value={ftp}
                                onChange={e => setFtp(Number(e.target.value))}
                            />
                            <label className="weight">
                                Gewicht
                                <input
                                    type="number"
                                    min={40}
                                    max={160}
                                    step={0.5}
                                    value={weightText}
                                    onChange={e => {
                                        const raw = e.target.value
                                        setWeightText(raw)
                                        const weight = Number(raw)
                                        if (Number.isFinite(weight) && weight >= 40 && weight <= 160)
                                            onSettings({ weight })
                                    }}
                                    onBlur={() => setWeightText(String(settings.weight))}
                                />
                                kg
                            </label>
                        </div>
                        <div className="power-meta">
                            <p>
                                FTP verschieben und sehen, was sie auf der Strecke bringt.{' '}
                                {ftp !== settings.ftp && (
                                    <button className="link" onClick={() => onSettings({ ftp })}>
                                        {ftp} W als meine FTP speichern
                                    </button>
                                )}
                            </p>
                            <button
                                type="button"
                                className={`button wind-toggle ${windOn ? 'primary' : ''}`}
                                aria-pressed={windOn}
                                disabled={windBusy}
                                onClick={toggleWind}
                                title="Aktuelles Wetter, Wind & Böen von Open-Meteo einbeziehen"
                            >
                                <Wind size={18} />{' '}
                                {windBusy
                                    ? 'Wetter …'
                                    : windOn && wind
                                      ? `${wind.condition} · ${int(wind.tempC)} °C · ${int(wind.speedKmh)} km/h ${windCompass(wind.fromDeg)}`
                                      : 'Live-Wind & Wetter'}
                            </button>
                        </div>
                        {windSummary && wind && (
                            <div className="wind-card">
                                <span>
                                    <b>Hinweg:</b> {formatHalfWind(windSummary.stats.firstHalfHeadwindMs)} ·{' '}
                                    <b>Rückweg:</b> {formatHalfWind(windSummary.stats.secondHalfHeadwindMs)}
                                    {windSummary.deltaMin !== 0 &&
                                        ` (${windSummary.deltaMin > 0 ? `+${windSummary.deltaMin}` : windSummary.deltaMin} min vs. Windstille)`}
                                </span>
                                <span className="dim">
                                    {wind.gustsKmh >= wind.speedKmh + 6
                                        ? `Böen bis ${int(wind.gustsKmh)} km/h`
                                        : 'Gleichmäßiger Wind'}
                                    {wind.precipitationMm > 0
                                        ? ` · Niederschlag ${dec(wind.precipitationMm)} mm/h`
                                        : ' · trocken'}
                                </span>
                                {windSummary.stats.preferReverse && (
                                    <span className="wind-tip">
                                        <ArrowLeftRight size={15} aria-hidden="true" />
                                        <span>
                                            Tipp: Umgekehrt fahren bringt dir auf dem Rückweg spürbar mehr Rückenwind!
                                        </span>
                                        {onReverse && (
                                            <button type="button" className="link wind-reverse" onClick={onReverse}>
                                                Richtung umkehren
                                            </button>
                                        )}
                                    </span>
                                )}
                            </div>
                        )}
                        <ol className="climb-list">
                            {climbs.map((c, i) => {
                                const seconds = times[c.to] - times[c.from]
                                const summitName = placeNames[placeKey(profile.position[c.to])]
                                return (
                                    <li key={c.from}>
                                        <button
                                            onPointerEnter={() => setPosition(c.from)}
                                            onFocus={() => setPosition(c.from)}
                                            onClick={() => setPosition(c.to)}
                                        >
                                            <span>
                                                <b>
                                                    {summitName ? `${i + 1}. ${summitName}` : `Anstieg ${i + 1}`}, ab km{' '}
                                                    {dec((c.from * profile.step) / 1000)}
                                                </b>
                                                <span>
                                                    {km(c.length)}, {hm(c.gain)}, {dec(c.grade)} %, oben auf{' '}
                                                    {int(profile.elevation[c.to])} m
                                                </span>
                                            </span>
                                            <span className="where" aria-hidden="true">
                                                <i
                                                    style={{
                                                        left: percentOf(c.from, last),
                                                        width: percentOf(c.to - c.from, last),
                                                    }}
                                                />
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
                                {percent(route.facts.network)} auf ausgeschilderten Radrouten,{' '}
                                {percent(route.facts.busy)} auf Landes- und Bundesstraßen.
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
                        Komoot und Garmin nehmen Strecken nur als Datei an. Die App lädt sie und öffnet die passende
                        Importseite.
                    </p>
                </div>
                <div>
                    <h2>Datenschutz</h2>
                    <LookupsToggle on={settings.lookups} onChange={lookups => onSettings({ lookups })} />
                </div>
            </section>
        </main>
    )
}

const percentOf = (part: number, whole: number) => `${(part / whole) * 100}%`
