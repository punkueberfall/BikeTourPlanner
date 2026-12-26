import { Cloud, CloudOff, KeyRound, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

export type SyncUiMode = 'unknown' | 'unavailable' | 'syncing' | 'ok' | 'offline' | 'unauthorized' | 'error'

export interface SyncStatusState {
    mode: SyncUiMode
    message: string
    lastSync: string | null
    user?: string
}

interface Props {
    status: SyncStatusState
    token: string
    onToken: (token: string) => void
    onSync: (overrideToken?: string) => void
}

export default function SyncStatus({ status, token, onToken, onSync }: Props) {
    const [open, setOpen] = useState(false)
    const [editToken, setEditToken] = useState(false)
    const [draftToken, setDraftToken] = useState(token)
    const wrap = useRef<HTMLDivElement>(null)

    useEffect(() => setDraftToken(token), [token])
    useEffect(() => {
        if (status.mode === 'unauthorized') setEditToken(true)
    }, [status.mode])

    useEffect(() => {
        if (!open) return
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false)
        }
        const onDown = (e: PointerEvent) => {
            if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false)
        }
        window.addEventListener('keydown', onKey)
        window.addEventListener('pointerdown', onDown)
        return () => {
            window.removeEventListener('keydown', onKey)
            window.removeEventListener('pointerdown', onDown)
        }
    }, [open])

    if (status.mode === 'unknown' || status.mode === 'unavailable') return null

    const bad = status.mode === 'error' || status.mode === 'unauthorized'
    const label =
        status.mode === 'syncing'
            ? 'Synchronisiere …'
            : status.mode === 'ok'
              ? status.lastSync
                  ? `Synchronisiert (${status.lastSync})`
                  : 'Synchronisiert'
              : status.message || 'Sync-Status'

    return (
        <div ref={wrap} className="sync-wrap">
            <button
                type="button"
                className={`icon sync-btn sync-${status.mode}`}
                aria-expanded={open}
                aria-label={`Touren-Sync: ${label}`}
                title={label}
                onClick={() => setOpen(o => !o)}
            >
                {status.mode === 'syncing' ? (
                    <RefreshCw size={20} className="spin" />
                ) : status.mode === 'ok' ? (
                    <Cloud size={20} />
                ) : (
                    <CloudOff size={20} />
                )}
            </button>
            {open && (
                <div className="sync-pop" role="dialog" aria-label="Touren-Sync">
                    <p className="sync-head">
                        <b>NAS-Sync</b>
                        <span className={bad ? 'error' : 'dim'}>
                            {status.mode === 'ok'
                                ? status.lastSync
                                    ? `Aktuell · ${status.lastSync}`
                                    : 'Aktuell'
                                : status.mode === 'syncing'
                                  ? 'Synchronisiere …'
                                  : status.message}
                        </span>
                        {status.user && <span className="dim">{status.user}</span>}
                    </p>
                    {editToken ? (
                        <form
                            className="sync-token-form"
                            onSubmit={e => {
                                e.preventDefault()
                                onToken(draftToken)
                                setEditToken(false)
                                onSync(draftToken)
                            }}
                        >
                            <input
                                type="password"
                                placeholder="SYNC_TOKEN eingeben"
                                aria-label="Sync-Token"
                                value={draftToken}
                                onChange={e => setDraftToken(e.target.value)}
                            />
                            <button className="button primary">Speichern</button>
                        </form>
                    ) : (
                        <div className="buttons">
                            <button
                                type="button"
                                className="button primary wide"
                                disabled={status.mode === 'syncing'}
                                onClick={() => onSync()}
                            >
                                <RefreshCw size={16} /> Jetzt synchronisieren
                            </button>
                            <button type="button" className="link dim" onClick={() => setEditToken(true)}>
                                <KeyRound size={14} /> {token ? 'Token ändern' : 'Sync-Token setzen'}
                            </button>
                        </div>
                    )}
                </div>
            )}
        </div>
    )
}
