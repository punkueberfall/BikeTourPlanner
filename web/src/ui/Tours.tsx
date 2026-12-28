import {
    CalendarCheck,
    Check,
    ChevronDown,
    Download,
    Map as MapIcon,
    Pencil,
    Search,
    Trash2,
    Upload,
    X,
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { date, hm, km } from '../lib/format'
import { fromGpx, localDate } from '../lib/gpx'
import { rideType } from '../lib/rideTypes'
import { isTour, newId, parseBackup, toBackup, type Tour } from '../lib/store'
import type { AddedCount } from '../lib/sync'
import { trackToStroke } from '../usePlanner'
import { MiniProfile, saveFile, TrackShape, type Notify } from './bits'

interface Props {
    tours: Tour[]
    /** gets the stored tour, because another tab may have changed it */
    onChange: (id: string, change: (tour: Tour) => Tour) => Promise<boolean>
    onImport: (tours: Tour[]) => Promise<AddedCount | null>
    onDelete: (tour: Tour) => void
    onOpen: (tour: Tour) => void
    notify: Notify
}

type Filter = 'all' | 'planned' | 'ridden'
type SortBy = 'newest' | 'distance' | 'ascend' | 'name'

const FILTERS: { id: Filter; name: string }[] = [
    { id: 'all', name: 'Alle' },
    { id: 'planned', name: 'Geplant' },
    { id: 'ridden', name: 'Gefahren' },
]

export default function Tours({ tours, onChange, onImport, onDelete, onOpen, notify }: Props) {
    const [filter, setFilter] = useState<Filter>('all')
    const [query, setQuery] = useState('')
    const [sortBy, setSortBy] = useState<SortBy>('newest')
    const picker = useRef<HTMLInputElement>(null)

    const shown = useMemo(() => {
        const q = query.trim().toLowerCase()
        const filtered = tours.filter(t => {
            if (filter !== 'all' && (filter === 'ridden') !== t.rides.length > 0) return false
            if (!q) return true
            if (t.name.toLowerCase().includes(q)) return true
            if (rideType(t.typeId).name.toLowerCase().includes(q)) return true
            return Object.values(t.route.placeNames ?? {}).some(p => p.toLowerCase().includes(q))
        })
        return [...filtered].sort((a, b) => {
            if (sortBy === 'distance') return b.route.distance - a.route.distance
            if (sortBy === 'ascend') return b.route.ascend - a.route.ascend
            if (sortBy === 'name') return a.name.localeCompare(b.name, 'de')
            return b.createdAt.localeCompare(a.createdAt)
        })
    }, [tours, filter, query, sortBy])

    const load = async (files: File[]) => {
        const added: Tour[] = []
        const problems: string[] = []
        for (const file of files) {
            try {
                const text = await file.text()
                if (/\.json$/i.test(file.name)) added.push(...parseBackup(text))
                else {
                    const tracks = fromGpx(text, file.name.replace(/\.gpx$/i, ''))
                    for (const track of tracks) {
                        const tour: Tour = {
                            id: newId(),
                            name: track.name,
                            createdAt: new Date().toISOString(),
                            typeId: 'tour',
                            strokes: [trackToStroke(track.route.coords)],
                            fidelity: 90,
                            route: track.route,
                            rides: track.date ? [track.date] : [],
                        }
                        if (isTour(tour)) added.push(tour)
                        else problems.push(`„${track.name}“: Die GPX-Strecke überschreitet die Grenzen für Tourdaten.`)
                    }
                }
            } catch (e) {
                problems.push(`${file.name}: ${e instanceof Error ? e.message : 'nicht lesbar'}`)
            }
        }
        const count = added.length ? await onImport(added) : null
        if (count?.skipped?.length) problems.push('Zusammenführung zu groß für Tour ' + count.skipped.join(', '))
        if (problems.length) notify(problems.join(' '))
        else if (count?.added === 1 && added.length === 1) notify(`„${added[0].name}“ importiert.`)
        else if (count) notify(`Import: ${count.added} neu, ${count.merged} ergänzt, ${count.same} unverändert.`)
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
                        onClick={() =>
                            saveFile(`touren-${localDate(new Date())}.json`, toBackup(tours), 'application/json')
                        }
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
                <div className="tours-bar">
                    <div className="tabs short" role="group" aria-label="Touren filtern">
                        {FILTERS.map(f => (
                            <button key={f.id} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                                {f.name}
                            </button>
                        ))}
                    </div>
                    <div className="tours-tools">
                        <div className="place-input tours-search">
                            <Search size={17} aria-hidden="true" />
                            <input
                                type="search"
                                value={query}
                                onChange={e => setQuery(e.target.value)}
                                placeholder="Tour oder Pass suchen …"
                                aria-label="Gespeicherte Touren durchsuchen"
                            />
                            {query && (
                                <button
                                    type="button"
                                    className="icon"
                                    onClick={() => setQuery('')}
                                    aria-label="Suche leeren"
                                >
                                    <X size={16} />
                                </button>
                            )}
                        </div>
                        <span className="select-wrap tours-sort">
                            <select
                                aria-label="Touren sortieren"
                                value={sortBy}
                                onChange={e => setSortBy(e.target.value as SortBy)}
                            >
                                <option value="newest">Neueste zuerst</option>
                                <option value="distance">Längste zuerst</option>
                                <option value="ascend">Meiste Höhenmeter</option>
                                <option value="name">Name (A–Z)</option>
                            </select>
                            <ChevronDown size={16} className="select-chevron" aria-hidden="true" />
                        </span>
                    </div>
                </div>
            )}

            {!shown.length && (
                <div className="empty">
                    <p>
                        {tours.length
                            ? query.trim()
                                ? 'Keine passende Tour gefunden.'
                                : 'Hier ist noch keine Tour.'
                            : 'Noch keine Tour gespeichert.'}
                    </p>
                    <p className="dim">
                        {query.trim()
                            ? 'Prüfe den Suchbegriff oder setze den Filter zurück.'
                            : 'Plane eine Strecke und speichere sie, oder lade eine GPX-Datei von Garmin, Komoot oder Strava.'}
                    </p>
                    {query.trim() ? (
                        <button type="button" className="button" onClick={() => setQuery('')}>
                            Suche zurücksetzen
                        </button>
                    ) : (
                        <a className="button primary" href="#/">
                            Strecke planen
                        </a>
                    )}
                </div>
            )}

            <ul className="tours">
                {shown.map(t => (
                    <TourCard
                        key={t.id}
                        tour={t}
                        onChange={onChange}
                        onDelete={onDelete}
                        onOpen={onOpen}
                        notify={notify}
                    />
                ))}
            </ul>
        </main>
    )
}

function TourCard({ tour, onChange, onDelete, onOpen, notify }: Omit<Props, 'tours' | 'onImport'> & { tour: Tour }) {
    const [asking, setAsking] = useState(false)
    const [renaming, setRenaming] = useState(false)
    const [draftName, setDraftName] = useState(tour.name)
    const today = localDate(new Date())
    const [day, setDay] = useState(today)
    const type = rideType(tour.typeId)

    const addRide = (d: string) => onChange(tour.id, t => ({ ...t, rides: [...t.rides, d].sort() }))

    const saveRename = async () => {
        const clean = draftName.trim()
        if (!clean || clean === tour.name) {
            setDraftName(tour.name)
            setRenaming(false)
            return
        }
        if (await onChange(tour.id, t => ({ ...t, name: clean }))) {
            setRenaming(false)
            notify(`Umbenannt in „${clean}“.`)
        }
    }

    return (
        <li className="tour" style={{ '--sky': `light-dark(${type.sky[0]}, ${type.sky[1]})` } as React.CSSProperties}>
            <a href={`#/tour/${tour.id}`} className="tour-view">
                <span className="tour-pic">
                    <TrackShape points={tour.route.coords} width={300} height={130} />
                    <MiniProfile coords={tour.route.coords} color="var(--deep)" />
                </span>
                {!renaming && <h2>{tour.name}</h2>}
                <span>
                    {type.name}, {km(tour.route.distance)}, {hm(tour.route.ascend)}
                </span>
            </a>
            {renaming && (
                <form
                    className="rename-form"
                    onSubmit={e => {
                        e.preventDefault()
                        saveRename()
                    }}
                >
                    <input
                        autoFocus
                        maxLength={80}
                        aria-label="Neuer Name der Tour"
                        value={draftName}
                        onChange={e => setDraftName(e.target.value)}
                        onKeyDown={e => {
                            if (e.key === 'Escape') {
                                setDraftName(tour.name)
                                setRenaming(false)
                            }
                        }}
                    />
                    <button className="button primary icon" aria-label="Namen speichern" title="Speichern">
                        <Check size={18} />
                    </button>
                    <button
                        type="button"
                        className="button icon"
                        aria-label="Umbenennen abbrechen"
                        title="Abbrechen"
                        onClick={() => {
                            setDraftName(tour.name)
                            setRenaming(false)
                        }}
                    >
                        <X size={18} />
                    </button>
                </form>
            )}
            {tour.rides.length > 0 && (
                <ul className="rides" aria-label="Gefahren am">
                    {tour.rides.map((r, i) => (
                        <li key={r + i}>
                            {date(r)}
                            <button
                                aria-label={`Fahrt vom ${date(r)} entfernen`}
                                onClick={async () => {
                                    const removed = await onChange(tour.id, t => {
                                        const at = t.rides.indexOf(r)
                                        return { ...t, rides: t.rides.filter((_, k) => k !== at) }
                                    })
                                    if (removed)
                                        notify(`Fahrt vom ${date(r)} entfernt.`, {
                                            label: 'Rückgängig',
                                            run: () => addRide(r),
                                        })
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
                        if (await addRide(day)) setAsking(false)
                    }}
                >
                    <input
                        type="date"
                        aria-label="Gefahren am"
                        required
                        max={today}
                        value={day}
                        onChange={e => setDay(e.target.value)}
                    />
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
                    <button
                        className="button icon"
                        onClick={() => {
                            setDraftName(tour.name)
                            setRenaming(r => !r)
                        }}
                        aria-label={`${tour.name} umbenennen`}
                        title="Umbenennen"
                    >
                        <Pencil size={18} />
                    </button>
                    <button
                        className="button icon"
                        onClick={() => onDelete(tour)}
                        aria-label={`${tour.name} löschen`}
                        title="Löschen"
                    >
                        <Trash2 size={18} />
                    </button>
                </div>
            )}
        </li>
    )
}
