import { useEffect, useRef, useState, type ReactNode } from 'react'

type Session = { expires: number; feedback?: string }
type Link = Session & { id: string; label: string; lastUsed: number | null }
type Command =
    | { action: 'list' }
    | { action: 'create'; label: string; days: number }
    | { action: 'extend'; id: string; days: number }
    | { action: 'revoke'; id: string }
const date = (ms: number) => new Date(ms).toLocaleString('de-AT', { dateStyle: 'medium', timeStyle: 'short' })

export function GuestAdmin() {
    const [key, setKey] = useState('')
    const [links, setLinks] = useState<Link[] | null>(null)
    const [label, setLabel] = useState('')
    const [days, setDays] = useState(30)
    const [fresh, setFresh] = useState('')
    const [message, setMessage] = useState('')
    const [busy, setBusy] = useState(false)
    const send = async (command: Command) => {
        if (busy) return
        setBusy(true)
        setMessage('')
        try {
            const response = await fetch('/api/invites', {
                method: 'POST',
                redirect: 'error',
                headers: { Authorization: 'Bearer ' + key.trim(), 'Content-Type': 'application/json' },
                body: JSON.stringify(command),
            })
            if (!response.ok) {
                setMessage(
                    response.status === 403
                        ? 'Verwaltungsschlüssel prüfen.'
                        : response.status === 404
                          ? 'Gästezugang oder Link nicht verfügbar.'
                          : response.status === 409
                            ? 'Bitte zuerst alte Links widerrufen.'
                            : 'Änderung fehlgeschlagen. Bitte erneut versuchen.',
                )
                return
            }
            const result = await response.json()
            if (!Array.isArray(result.links)) throw new Error()
            setLinks(result.links)
            if (result.url) {
                setFresh(result.url)
                setLabel('')
            }
            if (command.action === 'revoke') {
                setFresh('')
                setMessage('Link für alle Empfänger gesperrt.')
            }
            if (command.action === 'extend') setMessage('Laufzeit verlängert.')
        } catch {
            setMessage('Verwaltung nicht erreichbar. Prüfe die NAS-Konfiguration.')
        } finally {
            setBusy(false)
        }
    }
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(fresh)
            setMessage('Link kopiert.')
        } catch {
            setMessage('Bitte den Link im Feld markieren und kopieren.')
        }
    }
    return (
        <main className="page wrap invites">
            <a href="#/">← Zum Planer</a>
            <h1>Gästezugänge</h1>
            {links === null ? (
                <form
                    onSubmit={e => {
                        e.preventDefault()
                        void send({ action: 'list' })
                    }}
                >
                    <label>
                        Verwaltungsschlüssel
                        <input
                            type="password"
                            autoComplete="off"
                            required
                            value={key}
                            onChange={e => setKey(e.target.value)}
                        />
                    </label>
                    <button disabled={busy} className="button primary">
                        Verwaltung öffnen
                    </button>
                </form>
            ) : (
                <>
                    <p>
                        Alle mit dem Link können planen. Touren bleiben im jeweiligen Browser. Ein Widerruf gilt für
                        alle, die diesen Link verwenden.
                    </p>
                    <form
                        onSubmit={e => {
                            e.preventDefault()
                            void send({ action: 'create', label, days })
                        }}
                    >
                        <label>
                            Interner Name (optional)
                            <input
                                placeholder="z. B. Radgruppe Graz"
                                maxLength={60}
                                value={label}
                                onChange={e => setLabel(e.target.value)}
                            />
                        </label>
                        <label>
                            Laufzeit in Tagen
                            <input
                                required
                                type="number"
                                min={1}
                                max={365}
                                value={days || ''}
                                onChange={e => setDays(Number(e.target.value))}
                            />
                        </label>
                        <button disabled={busy || !!fresh} className="button primary">
                            Link erstellen
                        </button>
                    </form>
                    {fresh && (
                        <section>
                            <label>
                                Jetzt kopieren – der Link wird nur einmal angezeigt
                                <input readOnly value={fresh} onFocus={e => e.target.select()} />
                            </label>
                            <div>
                                <button className="button primary" onClick={copy}>
                                    Link kopieren
                                </button>
                                <button
                                    className="button"
                                    onClick={() => {
                                        setFresh('')
                                        setMessage('')
                                    }}
                                >
                                    Fertig
                                </button>
                            </div>
                        </section>
                    )}
                </>
            )}
            <p role="status">{message}</p>
            {links && (
                <>
                    <h2>Deine Links ({links.length})</h2>
                    {links.map(link => (
                        <section key={link.id}>
                            <strong>
                                {link.label || 'Gast'} · {link.id.slice(0, 6)}
                            </strong>
                            <p>
                                {link.expires <= Date.now() ? 'Abgelaufen am' : 'Gültig bis'} {date(link.expires)}
                            </p>
                            <p>Zuletzt geöffnet · {link.lastUsed ? date(link.lastUsed) : 'Noch nie'}</p>
                            <div>
                                <button
                                    className="button"
                                    disabled={busy}
                                    onClick={() => send({ action: 'extend', id: link.id, days: 30 })}
                                >
                                    +30 Tage
                                </button>
                                <button
                                    className="button"
                                    disabled={busy}
                                    onClick={() => {
                                        if (window.confirm('Diesen Link für alle Empfänger widerrufen?'))
                                            void send({ action: 'revoke', id: link.id })
                                    }}
                                >
                                    Widerrufen
                                </button>
                            </div>
                        </section>
                    ))}
                    <a href="#/">Verwaltung schließen</a>
                </>
            )}
        </main>
    )
}

export function takeKey() {
    if (!location.hash.startsWith('#invite=')) return null
    const key = location.hash.slice(8)
    history.replaceState(null, '', '/#/')
    return key
}

// Consume the fragment once, before mounting the planner or registering routing listeners.
export function GuestGate({ children, initialKey }: { children: ReactNode; initialKey: string | null }) {
    const [session, setSession] = useState<Session | null>(null)
    const [error, setError] = useState('')
    const dialog = useRef<HTMLDialogElement>(null)
    useEffect(() => {
        let current = true
        let sequence = 0
        let redeeming = false
        async function check(key: string | null) {
            if (key === null && redeeming) return
            redeeming = key !== null
            const request = ++sequence
            try {
                const res = await fetch('/api/guest/session', {
                    cache: 'no-store',
                    redirect: 'error',
                    signal: AbortSignal.timeout(10000),
                    ...(key !== null
                        ? {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ key }),
                          }
                        : {}),
                })
                if (!res.ok) {
                    if (!current || request !== sequence) return
                    setSession(null)
                    setError(
                        res.status === 403
                            ? 'Bitte öffne einen gültigen Einladungslink. Der bisherige Link ist möglicherweise abgelaufen oder wurde widerrufen.'
                            : 'Der Gastzugang ist gerade nicht verfügbar.',
                    )
                    return
                }
                const value = await res.json()
                if (!Number.isFinite(value.expires)) throw new Error()
                if (current && request === sequence) {
                    setSession(value)
                    setError('')
                }
            } catch {
                if (current && request === sequence)
                    setError('Keine Verbindung. Bitte öffne den Einladungslink erneut, sobald du online bist.')
            } finally {
                if (request === sequence) redeeming = false
            }
        }
        void check(initialKey)
        const refresh = () => {
            if (!document.hidden) void check(null)
        }
        const change = () => {
            const key = takeKey()
            if (key !== null) void check(key)
        }
        window.addEventListener('hashchange', change)
        document.addEventListener('visibilitychange', refresh)
        const timer = window.setInterval(refresh, 60000)
        return () => {
            current = false
            window.clearInterval(timer)
            window.removeEventListener('hashchange', change)
            document.removeEventListener('visibilitychange', refresh)
        }
    }, [initialKey])
    if (!session)
        return (
            <main className="page wrap invites">
                <h1>BikeTourPlanner</h1>
                <p role="status">{error || 'Einladung wird geprüft …'}</p>
            </main>
        )
    return (
        <>
            {children}
            <dialog ref={dialog} className="invites" aria-label="Gastzugang" id="guest-info">
                <h2>Dein Gastzugang</h2>
                <p>
                    Gültig bis {date(session.expires)}. Deine Touren bleiben in diesem Browser. Sichere sie unter Touren
                    → Backup. Bewahre deinen Link für andere Browser auf.
                </p>
                <p>Du kannst in den Kartenregionen planen, die auf dem Server installiert sind.</p>
                {session.feedback && (
                    <a className="button" href={'mailto:' + session.feedback + '?subject=BikeTourPlanner%20Feedback'}>
                        Feedback senden
                    </a>
                )}
                <button className="button primary" onClick={() => dialog.current?.close()}>
                    Schließen
                </button>
            </dialog>
        </>
    )
}
