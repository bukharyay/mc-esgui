import { useRef } from 'react'
import { Monitor, Smartphone } from 'lucide-react'

const OPTIONS = [
    { id: 'bedrock', label: 'Android / Bedrock', shortLabel: 'Android', icon: Smartphone },
    { id: 'java', label: 'PC / Java', shortLabel: 'PC / Java', icon: Monitor }
]

export function PlatformSelector({
    value = 'java',
    onChange,
    ariaLabel = 'Pilih platform Minecraft',
    label = 'Perangkat Minecraft',
    compact = false,
    className = ''
}) {
    const btnRefs = useRef([])

    const handleKeyDown = (ev, idx) => {
        if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return
        ev.preventDefault()
        const delta = ev.key === 'ArrowRight' ? 1 : -1
        const nextIdx = (idx + delta + OPTIONS.length) % OPTIONS.length
        const nextOpt = OPTIONS[nextIdx]
        if (nextOpt) {
            onChange?.(nextOpt.id)
            btnRefs.current[nextIdx]?.focus?.()
        }
    }

    return (
        <div className={`space-y-1.5 ${className}`}>
            {label && (
                <div className="text-[11px] font-medium text-[var(--ui-muted)]">{label}</div>
            )}
            <div
                role="radiogroup"
                aria-label={ariaLabel}
                className="grid grid-cols-2 gap-2"
            >
                {OPTIONS.map((opt, idx) => {
                    const Icon = opt.icon
                    const active = value === opt.id
                    return (
                        <button
                            key={opt.id}
                            ref={(el) => { btnRefs.current[idx] = el }}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            tabIndex={active ? 0 : -1}
                            onClick={() => onChange?.(opt.id)}
                            onKeyDown={(ev) => handleKeyDown(ev, idx)}
                            className={`h-11 sm:h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors ${
                                active
                                    ? 'bg-[var(--ui-accent)]/12 border-[var(--ui-accent)] text-[var(--ui-accent)] font-semibold'
                                    : 'bg-[var(--ui-bg)] border-[var(--ui-border)] text-[var(--ui-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-hover)]'
                            }`}
                        >
                            <Icon size={15} strokeWidth={1.7} aria-hidden="true" className="shrink-0" />
                            <span className="truncate">{compact ? opt.shortLabel : opt.label}</span>
                        </button>
                    )
                })}
            </div>
        </div>
    )
}
