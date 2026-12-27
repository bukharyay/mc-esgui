import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'

export function Sheet({
    open,
    onClose,
    title,
    subtitle,
    ariaLabel,
    variant = 'drawer',
    headerActions = null,
    footer = null,
    maxWidthClass = 'sm:max-w-md',
    panelClassName = '',
    bodyClassName = '',
    children
}) {
    const closeRef = useRef(null)
    const prevFocusRef = useRef(null)
    const onCloseRef = useRef(onClose)

    useEffect(() => {
        onCloseRef.current = onClose
    }, [onClose])

    useEffect(() => {
        if (!open) return
        prevFocusRef.current = typeof document !== 'undefined' ? document.activeElement : null
        const id = requestAnimationFrame(() => closeRef.current?.focus?.())
        const onKey = (ev) => {
            if (ev.key === 'Escape') {
                ev.stopPropagation()
                onCloseRef.current?.()
            }
        }
        window.addEventListener('keydown', onKey)
        return () => {
            cancelAnimationFrame(id)
            window.removeEventListener('keydown', onKey)
            prevFocusRef.current?.focus?.()
        }
    }, [open])

    if (!open) return null

    const isModal = variant === 'modal'
    const overlayCls = isModal
        ? 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--ui-backdrop)] backdrop-blur-[3px]'
        : 'fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end bg-[var(--ui-backdrop)] backdrop-blur-[3px]'
    const panelCls = isModal
        ? `sheet-enter w-full ${maxWidthClass} max-h-[88dvh] rounded-2xl bg-[var(--ui-surface)] border border-[var(--ui-border)] shadow-2xl flex flex-col overflow-hidden ${panelClassName}`.trim()
        : `sheet-enter w-full ${maxWidthClass} max-h-[86dvh] sm:max-h-full rounded-t-2xl sm:rounded-none sm:rounded-l-2xl bg-[var(--ui-surface)] sm:border-l border-[var(--ui-border)] shadow-2xl flex flex-col overflow-hidden ${panelClassName}`.trim()

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label={ariaLabel || title || 'Dialog'}
            className={overlayCls}
            onClick={onClose}
        >
            <div
                className={panelCls}
                style={!isModal ? { paddingBottom: 'env(safe-area-inset-bottom, 0px)' } : undefined}
                onClick={(e) => e.stopPropagation()}
            >
                {!isModal && (
                    <div className="sm:hidden pt-2 pb-0.5 flex justify-center shrink-0" aria-hidden="true">
                        <div className="w-10 h-1 rounded-full bg-[var(--ui-muted)]/30" />
                    </div>
                )}

                {(title || headerActions) && (
                    <div className="shrink-0 px-4 py-2.5 border-b border-[var(--ui-border)] flex items-center justify-between gap-2">
                        <div className="min-w-0">
                            {title && (
                                <div className="text-sm font-semibold text-[var(--ui-text)] truncate">
                                    {title}
                                </div>
                            )}
                            {subtitle && (
                                <div className="text-[11px] text-[var(--ui-muted)] truncate">
                                    {subtitle}
                                </div>
                            )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                            {headerActions}
                            <button
                                ref={closeRef}
                                type="button"
                                aria-label="Tutup"
                                onClick={onClose}
                                className="w-10 h-10 sm:w-8 sm:h-8 rounded-lg hover:bg-[var(--ui-hover)] text-[var(--ui-muted)] hover:text-[var(--ui-text)] flex items-center justify-center transition-colors"
                            >
                                <X size={16} strokeWidth={1.6} aria-hidden="true" />
                            </button>
                        </div>
                    </div>
                )}

                <div className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${bodyClassName}`.trim()}>
                    {children}
                </div>

                {footer && (
                    <div className="shrink-0 max-h-[45%] overflow-y-auto px-4 py-3 border-t border-[var(--ui-border)] bg-[var(--ui-surface)]">
                        {footer}
                    </div>
                )}
            </div>
        </div>
    )
}
