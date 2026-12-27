import { X } from 'lucide-react'

export function Toast({ toast, onDismiss }) {
    if (!toast) return null
    const tone = toast.kind === 'error'
        ? 'border-[var(--ui-red)]/35 text-[var(--ui-red)]'
        : toast.kind === 'success'
            ? 'border-[var(--ui-green)]/35 text-[var(--ui-green)]'
            : 'border-[var(--ui-border)] text-[var(--ui-text)]'

    return (
        <div
            role={toast.kind === 'error' ? 'alert' : 'status'}
            className="fixed z-[60] top-[calc(0.5rem+env(safe-area-inset-top))] md:top-auto md:bottom-4 right-3 left-3 sm:left-auto flex justify-end pointer-events-none"
        >
            <div className={`pointer-events-auto max-w-sm py-2 pl-3.5 pr-2 rounded-xl border bg-[var(--ui-surface)] shadow-lg text-xs flex items-center gap-2 ${tone}`}>
                <span className="leading-snug">{toast.message}</span>
                <button
                    type="button"
                    aria-label="Tutup notifikasi"
                    className="w-9 h-9 md:w-6 md:h-6 -my-1 rounded-lg flex items-center justify-center text-[var(--ui-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-hover)] shrink-0 transition-colors"
                    onClick={onDismiss}
                >
                    <X size={14} strokeWidth={1.6} aria-hidden="true" />
                </button>
            </div>
        </div>
    )
}
