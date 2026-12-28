/** Owns the notifications: their order, their lifetime and the cleanup of their timers. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Notify } from './ui/bits'

export interface ToastItem {
    id: number
    text: string
    action?: { label: string; run: () => void }
}

export function useToasts() {
    const [toasts, setToasts] = useState<ToastItem[]>([])
    const toastSeq = useRef(0)
    const toastTimers = useRef<Map<number, number>>(new Map())

    const dismissToast = useCallback((id: number) => {
        const timer = toastTimers.current.get(id)
        if (timer !== undefined) {
            window.clearTimeout(timer)
            toastTimers.current.delete(id)
        }
        setToasts(list => list.filter(t => t.id !== id))
    }, [])

    const notify = useCallback<Notify>(
        (text, action) => {
            const id = ++toastSeq.current
            setToasts(prev => {
                // Never evict an active Undo/action toast when a background info toast arrives
                const next = [...prev, { id, text, action }]
                if (next.length <= 3) return next
                const dropIdx = next.findIndex(t => !t.action)
                const evict = next[Math.max(dropIdx, 0)]
                const oldTimer = toastTimers.current.get(evict.id)
                if (oldTimer !== undefined) {
                    window.clearTimeout(oldTimer)
                    toastTimers.current.delete(evict.id)
                }
                return next.filter(t => t.id !== evict.id)
            })
            const ttl = action ? 9000 : 6500
            toastTimers.current.set(
                id,
                window.setTimeout(() => dismissToast(id), ttl),
            )
        },
        [dismissToast],
    )

    useEffect(
        () => () => {
            for (const timer of toastTimers.current.values()) window.clearTimeout(timer)
            toastTimers.current.clear()
        },
        [],
    )

    return { toasts, notify, dismissToast }
}
