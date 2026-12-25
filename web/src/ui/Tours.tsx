import { CalendarCheck, Download, Map as MapIcon, Trash2, Upload, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { date, hm, km } from '../lib/format'
import { fromGpx, localDate } from '../lib/gpx'
import { rideType } from '../lib/rideTypes'
import { parseBackup, toBackup, type Tour, newId } from '../lib/store'
import { trackToStroke } from '../usePlanner'
import { MiniProfile, saveFile, TrackShape, type Notify } from './bits'

interface Props {
    tours: Tour[]
    onChange: (tours: Tour[]) => Promise<boolean>
    onDelete: (tour: Tour) => void
    onOpen: (tour: Tour) => void
    notify: Notify
}

type Filter = 'all' | 'planned' | 'ridden'
const FILTERS: { id: Filter; name: string }[] = [
    { id: 'all', name: 'Alle' },
    { id: 'planned', name: 'Geplant' },
    { id: 'ridden', name: 'Gefahren' },
]

export default function Tours({ tours, onChange, onDelete, onOpen, notify }: Props) {
    const [filter, setFilter] = useState<Filter>('all')
    const picker = useRef<HTMLInputElement>(null)
    const shown = tours.filter(t => filter === 'all' || (filter === 'ridden') === t.rides.length > 0)

    const load = async (files: File[]) => {
        const added: Tour[] = []
        const problems: string[] = []
        for (const file of files) {
            try {
                const text = await file.text()
                if (/\.json$/i.test(file.name)) added.push(...parseBackup(text))
                else {
                    const track = fromGpx(text, file.name.replace(/\.gpx$/i, ''))
                    added.push({
                        id: newId(),
                        name: track.name,
                        createdAt: new Date().toISOString(),
                        typeId: 'tour',
                        strokes: [trackToStroke(track.route.coords)],
                        fidelity: 90,
                        route: track.route,
                        rides: track.date ? [track.date] : [],
                    })
                }
            } catch (e) {
                problems.push(`${file.name}: ${e instanceof Error ? e.message : 'nicht lesbar'}`)
            }
        }
        const stored = !added.length || (await onChange(added))
        if (problems.length) notify(problems.join(' '))
        else if (stored) notify(added.length === 1 ? `„${added[0].name}“ importiert.` : `${added.length} Touren importiert.`)
    }

    return (
        <main className="page wrap">
            <div className="page-head">
                <h1>Meine Touren</h1>
                <div className="buttons">
                    <button className="button" onClick={() => picker.current!.click()}>
                        <Upload size={18} /> GPX oder Backup laden
                    </button>
                    <button
                        className="button"
                        disabled={!tours.length}
                        onClick={() => saveFile(`touren-${localDate(new Date())}.json`, toBackup(tours), 'application/json')}
                    >
                        <Download size={18} /> Backup
                    </button>
                    <input
                        ref={picker}
                        type="file"
                        accept=".gpx,.json"
                        multiple
                        hidden
                        onChange={e => {
                            load([...e.target.files!])
                            e.target.value = ''
                        }}
                    />
                </div>
            </div>

            {tours.length > 0 && (
                <div className="tabs short" role="group" aria-label="Touren filtern">
                    {FILTERS.map(f => (
                        <button key={f.id} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                            {f.name}
                        </button>
                    ))}
                </div>
            )}

            {!shown.length && (
                <div className="empty">
                    <p>{tours.length ? 'Hier ist noch keine Tour.' : 'Noch keine Tour gespeichert.'}</p>
                    <p className="dim">Plane eine Strecke und speichere sie, oder lade eine GPX-Datei von Garmin, Komoot oder Strava.</p>
                    <a className="button primary" href="#/">
                        Strecke planen
                    </a>
                </div>
            )}

            <ul className="tours">
                {shown.map(t => (
                    <TourCard key={t.id} tour={t} onChange={onChange} onDelete={onDelete} onOpen={onOpen} notify={notify} />
                ))}
            </ul>
        </main>
    )
}

function TourCard({ tour, onChange, onDelete, onOpen, notify }: Omit<Props, 'tours'> & { tour: Tour }) {
    const [asking, setAsking] = useState(false)
    const today = localDate(new Date())
    const [day, setDay] = useState(today)
    const type = rideType(tour.typeId)
    return (
        <li className="tour" style={{ '--sky': `light-dark(${type.sky[0]}, ${type.sky[1]})` } as React.CSSProperties}>
            <a href={`#/tour/${tour.id}`} className="tour-view">
                <span className="tour-pic">
                    <TrackShape points={tour.route.coords} width={300} height={130} />
                    <MiniProfile coords={tour.route.coords} color="var(--deep)" />
                </span>
                <h2>{tour.name}</h2>
                <span>
                    {type.name}, {km(tour.route.distance)}, {hm(tour.route.ascend)}
                </span>
            </a>
            {tour.rides.length > 0 && (
                <ul className="rides" aria-label="Gefahren am">
                    {tour.rides.map((r, i) => (
                        <li key={r + i}>
                            {date(r)}
                            <button
                                aria-label={`Fahrt vom ${date(r)} entfernen`}
                                onClick={() => {
                                    onChange([{ ...tour, rides: tour.rides.filter((_, k) => k !== i) }])
                                    notify(`Fahrt vom ${date(r)} entfernt.`, { label: 'Rückgängig', run: () => onChange([tour]) })
                                }}
                            >
                                <X size={14} />
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            {asking ? (
                <form
                    className="ride-form"
                    onSubmit={async e => {
                        e.preventDefault()
                        if (await onChange([{ ...tour, rides: [...tour.rides, day].sort() }])) setAsking(false)
                    }}
                >
                    <input type="date" aria-label="Gefahren am" required max={today} value={day} onChange={e => setDay(e.target.value)} />
                    <button className="button primary">Eintragen</button>
                    <button type="button" className="button" onClick={() => setAsking(false)}>
                        Abbrechen
                    </button>
                </form>
            ) : (
                <div className="tour-actions">
                    <button className="button" onClick={() => setAsking(true)}>
                        <CalendarCheck size={18} /> Gefahren
                    </button>
                    <button className="button" onClick={() => onOpen(tour)}>
                        <MapIcon size={18} /> Karte
                    </button>
                    <button className="button icon" onClick={() => onDelete(tour)} aria-label={`${tour.name} löschen`} title="Löschen">
                        <Trash2 size={18} />
                    </button>
                </div>
            )}
        </li>
    )
}
