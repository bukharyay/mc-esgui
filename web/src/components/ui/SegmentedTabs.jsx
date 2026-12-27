import { useRef } from 'react'

export function SegmentedTabs({
    items = [],
    value,
    onChange,
    ariaLabel,
    size = 'md',
    fullWidth = false,
    className = ''
}) {
    const btnRefs = useRef([])
    const isSm = size === 'sm'
    const wrapCls = isSm
        ? `${fullWidth ? 'grid' : 'inline-flex'} h-8 p-0 gap-0 rounded-lg bg-[var(--ui-bg)] border border-[var(--ui-border)] overflow-hidden ${className}`
        : `${fullWidth ? 'grid' : 'inline-flex'} gap-0.5 p-0.5 rounded-xl bg-[var(--ui-bg)] border border-[var(--ui-border)] ${className}`
    const btnSize = isSm
        ? 'h-full px-2 sm:px-3 text-[11px] rounded-none border-r last:border-r-0 border-[var(--ui-border)]'
        : 'h-8 px-3 text-xs rounded-lg'

    const handleKeyDown = (ev, idx) => {
        if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return
        if (!items.length) return
        ev.preventDefault()
        const delta = ev.key === 'ArrowRight' ? 1 : -1
        const nextIdx = (idx + delta + items.length) % items.length
        const nextItem = items[nextIdx]
        if (nextItem) {
            onChange?.(nextItem.id)
            btnRefs.current[nextIdx]?.focus?.()
        }
    }

    return (
        <div
            role="tablist"
            aria-label={ariaLabel}
            className={wrapCls}
            style={fullWidth ? { gridTemplateColumns: `repeat(${Math.max(1, items.length)}, minmax(0, 1fr))` } : undefined}
        >
            {items.map((item, idx) => {
                const active = item.id === value
                return (
                    <button
                        key={item.id}
                        ref={(el) => { btnRefs.current[idx] = el }}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        tabIndex={active ? 0 : -1}
                        onClick={() => onChange?.(item.id)}
                        onKeyDown={(ev) => handleKeyDown(ev, idx)}
                        className={`${btnSize} font-medium transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
                            active
                                ? (isSm ? 'bg-[var(--ui-hover)] text-[var(--ui-accent)]' : 'bg-[var(--ui-hover)] text-[var(--ui-text)]')
                                : 'text-[var(--ui-muted)] hover:text-[var(--ui-text)]'
                        }`}
                    >
                        <span>{item.label}</span>
                        {item.count != null && item.count > 0 && (
                            <span className={`num text-[11px] ${active ? 'text-[var(--ui-accent)]' : 'text-[var(--ui-muted)]'}`}>
                                {item.count}
                            </span>
                        )}
                    </button>
                )
            })}
        </div>
    )
}
