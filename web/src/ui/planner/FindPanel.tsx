import { LocateFixed, MapPin, Search as SearchIcon, Wind } from 'lucide-react'
import { compass, duration, hm, int, km, percent } from '../../lib/format'
import { formatDeviationShare, waysDeviation, type RideType, type WaysId } from '../../lib/rideTypes'
import type { Point2 } from '../../lib/routing'
import type { Range, Shape, Suggestion } from '../../lib/suggest'
import { windCompass, type LiveWeather } from '../../lib/weather'
import { MiniProfile } from '../bits'
import { RangeField } from './Controls'

const SHAPES: { id: Shape; name: string }[] = [
    { id: 'loop', name: 'Rundkurs' },
    { id: 'return', name: 'Hin und zurück' },
    { id: 'oneway', name: 'Nur hin' },
]

export const ascendLimit = (length: Range) => Math.max(100, Math.round((length[1] * 40) / 100) * 100)

function ascendText([min, max]: Range): string {
    if (max === Infinity) return min ? `ab ${hm(min)}` : 'egal'
    return min ? `${int(min)} bis ${hm(max)}` : `bis ${hm(max)}`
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
            return `${percent(f.unpaved)} unbefestigt, ${int(Math.round(f.turnsPerKm * 10))} Abzweigungen auf 10 km`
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

interface Props {
    type: RideType
    ways: WaysId
    start: Point2 | null
    shape: Shape
    length: Range
    ascend: Range
    windOpt: boolean
    searchWind: LiveWeather | null
    searching: boolean
    progress: [number, number] | null
    searchError: string
    suggestions?: Suggestion[]
    missed: boolean
    selected: number | null
    suggestionMeta: { seconds: number; windNote: string }[]
    onLocate: () => void
    onShape: (shape: Shape) => void
    onLength: (length: Range) => void
    onAscend: (ascend: Range) => void
    onToggleWind: () => void
    onFind: () => void
    onCancel: () => void
    onChoose: (list: Suggestion[], index: number) => void
}

export function FindPanel({
    type,
    ways,
    start,
    shape,
    length,
    ascend,
    windOpt,
    searchWind,
    searching,
    progress,
    searchError,
    suggestions,
    missed,
    selected,
    suggestionMeta,
    onLocate,
    onShape,
    onLength,
    onAscend,
    onToggleWind,
    onFind,
    onCancel,
    onChoose,
}: Props) {
    const maxAscend = ascendLimit(length)
    return (
        <section className="block">
            <div className="start-row">
                <MapPin size={20} />
                <p>
                    {start
                        ? 'Start ist gesetzt. Tippe auf die Karte, um ihn zu verschieben.'
                        : 'Start ist die Kartenmitte. Tippe auf die Karte, um ihn zu setzen.'}
                </p>
                <button className="icon" onClick={onLocate} title="Mein Standort" aria-label="Mein Standort als Start">
                    <LocateFixed size={20} />
                </button>
            </div>
            <div className="tabs" role="group" aria-label="Form der Strecke">
                {SHAPES.map(s => (
                    <button key={s.id} aria-pressed={shape === s.id} onClick={() => onShape(s.id)}>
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
                    onLength(next)
                    const limit = ascendLimit(next)
                    onAscend([Math.min(ascend[0], limit - 50), ascend[1] >= limit ? Infinity : ascend[1]])
                }}
            />
            <RangeField
                label="Höhenmeter"
                text={ascendText(ascend)}
                min={0}
                max={maxAscend}
                step={maxAscend > 400 ? 50 : 10}
                value={[ascend[0], Math.min(ascend[1], maxAscend)]}
                onChange={([lo, hi]) => onAscend([lo, hi >= maxAscend ? Infinity : hi])}
            />
            <button
                type="button"
                className={`button wide wind-opt ${windOpt ? 'active' : ''}`}
                aria-pressed={windOpt}
                onClick={onToggleWind}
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
                <button className="button primary wide" onClick={onFind} disabled={searching}>
                    <SearchIcon size={18} />{' '}
                    {searching
                        ? progress && progress[1] > 0
                            ? `Suche … ${progress[0]}/${progress[1]}`
                            : 'Suche in alle Richtungen …'
                        : 'Strecken suchen'}
                </button>
                {searching && (
                    <button type="button" className="button" onClick={onCancel}>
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
                    {suggestions.map((s, i) => {
                        const deviation = waysDeviation(ways, s.route.facts)
                        return (
                            <li key={s.heading}>
                                <button aria-pressed={selected === i} onClick={() => onChoose(suggestions, i)}>
                                    <MiniProfile coords={s.route.coords} />
                                    <b>Richtung {compass(s.heading)}</b>
                                    <span>
                                        {km(s.route.distance)}, {hm(s.route.ascend)},{' '}
                                        {duration(suggestionMeta[i]?.seconds ?? 0)}
                                    </span>
                                    <span className="dim">
                                        {[reason(s, type.id, ways), suggestionMeta[i]?.windNote]
                                            .filter(Boolean)
                                            .join(' · ')}
                                    </span>
                                    {deviation && (
                                        <span className="ways-deviation">
                                            Abweichung:{' '}
                                            {deviation.kind === 'cycleway'
                                                ? `${formatDeviationShare(deviation.share)} nicht Radweg`
                                                : `${formatDeviationShare(deviation.share)} größere Straße`}
                                        </span>
                                    )}
                                </button>
                            </li>
                        )
                    })}
                </ol>
            )}
        </section>
    )
}
