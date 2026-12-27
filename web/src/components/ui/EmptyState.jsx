import { AlertCircle, Inbox, Loader2 } from 'lucide-react'

export function EmptyState({
    kind = 'empty',
    title,
    description,
    actionLabel,
    onAction,
    icon: CustomIcon = null,
    className = ''
}) {
    const isError = kind === 'error'
    const isLoading = kind === 'loading'
    const Icon = CustomIcon || (isError ? AlertCircle : isLoading ? Loader2 : Inbox)
    const iconTone = isError
        ? 'text-[var(--ui-red)]'
        : isLoading
            ? 'text-[var(--ui-accent)] animate-spin'
            : 'text-[var(--ui-muted)]'
    const defaultTitle = isError
        ? 'Gagal memuat data'
        : isLoading
            ? 'Memuat data...'
            : 'Belum ada data'

    return (
        <div
            role={isError ? 'alert' : isLoading ? 'status' : undefined}
            className={`flex flex-col items-center justify-center text-center gap-2 px-4 py-8 ${className}`}
        >
            <Icon size={22} strokeWidth={1.6} className={iconTone} aria-hidden="true" />
            <div className="space-y-1 max-w-sm">
                <div className="text-xs font-semibold text-[var(--ui-text)]">
                    {title || defaultTitle}
                </div>
                {description && (
                    <div className="text-[11px] leading-relaxed text-[var(--ui-muted)]">
                        {description}
                    </div>
                )}
            </div>
            {actionLabel && onAction && (
                <button
                    type="button"
                    onClick={onAction}
                    className="mt-1 h-10 sm:h-8 px-3.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] hover:bg-[var(--ui-hover)] text-xs font-medium text-[var(--ui-text)] transition-colors"
                >
                    {actionLabel}
                </button>
            )}
        </div>
    )
}
