const TONES = {
    neutral: 'bg-[var(--ui-bg)] text-[var(--ui-muted)] border-[var(--ui-border)]',
    accent: 'bg-[var(--ui-accent)]/12 text-[var(--ui-accent)] border-[var(--ui-accent)]/25',
    success: 'bg-[var(--ui-green)]/12 text-[var(--ui-green)] border-[var(--ui-green)]/25',
    warning: 'bg-[var(--ui-yellow)]/12 text-[var(--ui-yellow)] border-[var(--ui-yellow)]/25',
    danger: 'bg-[var(--ui-red)]/12 text-[var(--ui-red)] border-[var(--ui-red)]/25'
}

const DOT_TONES = {
    neutral: 'bg-[var(--ui-muted)]',
    accent: 'bg-[var(--ui-accent)]',
    success: 'bg-[var(--ui-green)]',
    warning: 'bg-[var(--ui-yellow)]',
    danger: 'bg-[var(--ui-red)]'
}

export function StatusBadge({
    tone = 'neutral',
    dot = false,
    numeric = false,
    className = '',
    title,
    children
}) {
    const toneCls = TONES[tone] || TONES.neutral
    const dotCls = DOT_TONES[tone] || DOT_TONES.neutral
    return (
        <span
            title={title}
            className={`inline-flex items-center gap-1.5 h-[22px] px-2 rounded-md border text-[11px] font-medium leading-none whitespace-nowrap shrink-0 ${numeric ? 'num' : ''} ${toneCls} ${className}`}
        >
            {dot && (
                <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotCls}`}
                    aria-hidden="true"
                />
            )}
            <span>{children}</span>
        </span>
    )
}
