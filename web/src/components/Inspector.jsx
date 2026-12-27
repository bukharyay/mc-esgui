import { useEffect } from 'react'
import { X } from 'lucide-react'
import { Button } from './ui/index.js'

export function Inspector({ title, subtitle, icon = null, width = 340, onClose, children }) {
    useEffect(() => {
        if (!title) return
        const onKey = (ev) => {
            if (ev.key !== 'Escape') return
            if (window.innerWidth >= 768) return
            onClose?.()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [title, onClose])

    if (!title) return null

    return (
        <>
            <div
                aria-hidden="true"
                onClick={onClose}
                className="md:hidden fixed inset-0 z-40 bg-[var(--ui-backdrop)]"
            />
            <aside
                aria-label={`Detail ${title}`}
                style={{
                    '--inspector-w': `${width}px`,
                    paddingBottom: 'env(safe-area-inset-bottom, 0px)'
                }}
                className="sheet-enter md:animate-none fixed md:static bottom-0 md:bottom-auto left-0 right-0 md:left-auto md:right-auto z-50 md:z-auto max-h-[78dvh] md:max-h-none w-full md:w-[var(--inspector-w)] shrink-0 bg-[var(--ui-surface)] border-t md:border-t-0 md:border-l border-[var(--ui-border)] rounded-t-2xl md:rounded-none shadow-2xl md:shadow-none flex flex-col overflow-hidden"
            >
                <div className="md:hidden pt-2 pb-0.5 flex justify-center shrink-0" aria-hidden="true">
                    <div className="w-10 h-1 rounded-full bg-[var(--ui-muted)]/30" />
                </div>
                <div className="min-h-12 md:h-11 shrink-0 px-4 md:px-3 py-2 border-b border-[var(--ui-border)] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                        {icon}
                        <div className="min-w-0">
                            <div className="text-sm md:text-xs font-semibold text-[var(--ui-text)] truncate">{title}</div>
                            {subtitle && <div className="text-[11px] num text-[var(--ui-muted)] truncate">{subtitle}</div>}
                        </div>
                    </div>
                    <Button
                        variant="ghost"
                        size="sm"
                        iconOnly
                        aria-label="Tutup panel detail"
                        onClick={onClose}
                        title="Tutup"
                        className="shrink-0"
                    >
                        <X size={16} strokeWidth={1.6} aria-hidden="true" />
                    </Button>
                </div>
                <div className="p-4 md:p-3 overflow-y-auto text-xs space-y-3">
                    {children}
                </div>
            </aside>
        </>
    )
}
