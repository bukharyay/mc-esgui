const BUTTON_BASE = 'inline-flex items-center justify-center gap-1.5 rounded-lg text-xs whitespace-nowrap transition-colors disabled:opacity-50'

const BUTTON_VARIANTS = {
    primary: 'bg-[var(--ui-accent)] text-[var(--ui-on-accent)] font-semibold hover:brightness-105',
    secondary: 'border border-[var(--ui-border)] bg-[var(--ui-bg)] text-[var(--ui-text)] font-medium hover:bg-[var(--ui-hover)]',
    ghost: 'bg-transparent text-[var(--ui-muted)] font-medium hover:text-[var(--ui-text)] hover:bg-[var(--ui-hover)]',
    danger: 'border border-[var(--ui-red)]/35 bg-[var(--ui-bg)] text-[var(--ui-red)] font-medium hover:bg-[var(--ui-red)]/10',
    'danger-solid': 'bg-[var(--ui-red)] text-[var(--ui-on-red)] font-semibold hover:brightness-95',
    warning: 'border border-[var(--ui-yellow)]/35 bg-[var(--ui-bg)] text-[var(--ui-yellow)] font-medium hover:bg-[var(--ui-yellow)]/10',
    'warning-solid': 'bg-[var(--ui-yellow)] text-[var(--ui-on-yellow)] font-semibold hover:brightness-95',
    success: 'border border-[var(--ui-green)]/35 bg-[var(--ui-bg)] text-[var(--ui-green)] font-medium hover:bg-[var(--ui-green)]/10'
}

const BUTTON_SIZES = {
    md: 'h-11 sm:h-9 px-4',
    sm: 'h-10 md:h-8 px-3',
    bar: 'h-8 px-2.5'
}

const BUTTON_ICON_SIZES = {
    md: 'w-11 h-11 sm:w-9 sm:h-9',
    sm: 'w-10 h-10 md:w-8 md:h-8',
    bar: 'w-8 h-8'
}

export function getButtonClass({
    variant = 'secondary',
    size = 'md',
    iconOnly = false,
    fullWidth = false,
    className = ''
} = {}) {
    const v = BUTTON_VARIANTS[variant] || BUTTON_VARIANTS.secondary
    const s = iconOnly
        ? (BUTTON_ICON_SIZES[size] || BUTTON_ICON_SIZES.md)
        : (BUTTON_SIZES[size] || BUTTON_SIZES.md)
    const w = fullWidth ? 'w-full' : ''
    return [BUTTON_BASE, s, v, w, className].filter(Boolean).join(' ')
}

const INPUT_SIZES = {
    md: 'h-11 sm:h-9',
    sm: 'h-10 md:h-8'
}

export function getInputClass({ error = false, size = 'md', className = '' } = {}) {
    const border = error ? 'border-[var(--ui-red)]/70' : 'border-[var(--ui-border)]'
    const s = INPUT_SIZES[size] || INPUT_SIZES.md
    return [
        'w-full px-3 rounded-lg bg-[var(--ui-bg)] border text-[var(--ui-text)] text-xs focus:border-[var(--ui-accent)]',
        s,
        border,
        className
    ].filter(Boolean).join(' ')
}

const SELECT_SIZES = {
    md: 'h-11 sm:h-9',
    sm: 'h-10 md:h-8',
    bar: 'h-8'
}

export function getSelectClass({ size = 'sm', className = '' } = {}) {
    const s = SELECT_SIZES[size] || SELECT_SIZES.sm
    return [
        'px-2.5 rounded-lg bg-[var(--ui-bg)] border border-[var(--ui-border)] text-[var(--ui-text)] text-xs focus:border-[var(--ui-accent)]',
        s,
        className
    ].filter(Boolean).join(' ')
}
