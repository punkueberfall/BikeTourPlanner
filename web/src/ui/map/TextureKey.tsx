import { ChevronDown, ChevronUp } from 'lucide-react'
import { useState } from 'react'
import { km } from '../../lib/format'
import { patterns, type Mode, type textures } from './textures'

export function TextureKey({
    active,
    pinned,
    preview,
    select,
    mode,
    change,
    legend,
    distance,
}: {
    active: number | null
    pinned: number | null
    preview: (pattern: number | null) => void
    select: (pattern: number) => void
    mode: Mode
    change: (m: Mode) => void
    legend: ReturnType<typeof textures>['legend']
    distance: number
}) {
    const [expanded, setExpanded] = useState(true)
    return (
        <section className="texture-key" aria-label="Streckenlegende">
            <div>
                <button type="button" aria-pressed={mode === 'ground'} onClick={() => change('ground')}>
                    Belag
                </button>
                <button type="button" aria-pressed={mode === 'road'} onClick={() => change('road')}>
                    Wegtyp
                </button>
                <button
                    type="button"
                    aria-label="Legende"
                    aria-expanded={expanded}
                    onClick={() => {
                        preview(null)
                        setExpanded(!expanded)
                    }}
                >
                    {expanded ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
                </button>
            </div>
            {expanded && (
                <ul>
                    {legend.map(({ label, pattern, share }) => {
                        const length = distance * share
                        return (
                            <li key={label}>
                                <button
                                    type="button"
                                    aria-pressed={pinned === pattern}
                                    data-active={active === pattern}
                                    onPointerEnter={e => {
                                        if (e.pointerType === 'mouse') preview(pattern)
                                    }}
                                    onPointerLeave={() => preview(null)}
                                    onFocus={e => {
                                        if (e.currentTarget.matches(':focus-visible')) preview(pattern)
                                    }}
                                    onBlur={() => preview(null)}
                                    onClick={() => select(pattern)}
                                >
                                    <svg width="44" height="12" aria-hidden="true">
                                        <path d="M5 6H39" stroke="#0d3b45" strokeWidth="9" strokeLinecap="round" />
                                        <path d="M5 6H39" stroke="#ffd84d" strokeWidth="5" strokeLinecap="round" />
                                        {pattern > 0 && (
                                            <path
                                                d="M5 6H39"
                                                stroke="#0d3b45"
                                                strokeWidth="2"
                                                strokeDasharray={patterns[pattern].map(x => 2 * x).join(' ')}
                                            />
                                        )}
                                    </svg>
                                    {label}
                                    <strong>{length < 1000 ? Math.ceil(length) + ' m' : km(length)}</strong>
                                </button>
                            </li>
                        )
                    })}
                </ul>
            )}
        </section>
    )
}
