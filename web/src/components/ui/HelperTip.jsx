import { useEffect, useId, useRef, useState } from 'react'
import { HelpCircle } from 'lucide-react'

export function HelperTip({ text, label = 'Penjelasan istilah', className = '' }) {
    const [open, setOpen] = useState(false)
    const [pos, setPos] = useState({ top: 0, left: 0, above: false })
    const btnRef = useRef(null)
    const tipRef = useRef(null)
    const tipId = useId()

    const updatePos = () => {
        const rect = btnRef.current?.getBoundingClientRect()
        if (!rect) return
        const tipW = 240
        const left = Math.max(8, Math.min(window.innerWidth - tipW - 8, rect.left + rect.width / 2 - tipW / 2))
        const preferBelow = rect.bottom + 8 + 90 < window.innerHeight
        const top = preferBelow ? rect.bottom + 6 : Math.max(8, rect.top - 6)
        setPos({ top, left, above: !preferBelow })
    }

    useEffect(() => {
        if (!open) return
        updatePos()
        const onKey = (ev) => {
            if (ev.key === 'Escape') {
                ev.stopPropagation()
                setOpen(false)
                btnRef.current?.focus?.()
            }
        }
        const onPointer = (ev) => {
            if (btnRef.current?.contains(ev.target)) return
            if (tipRef.current?.contains(ev.target)) return
            setOpen(false)
        }
        window.addEventListener('keydown', onKey, true)
        window.addEventListener('pointerdown', onPointer)
        window.addEventListener('resize', updatePos)
        window.addEventListener('scroll', updatePos, true)
        return () => {
            window.removeEventListener('keydown', onKey, true)
            window.removeEventListener('pointerdown', onPointer)
            window.removeEventListener('resize', updatePos)
            window.removeEventListener('scroll', updatePos, true)
        }
    }, [open])

    if (!text) return null

    return (
        <>
            <button
                ref={btnRef}
                type="button"
                aria-label={label}
                aria-expanded={open}
                aria-controls={open ? tipId : undefined}
                onClick={(ev) => {
                    ev.stopPropagation()
                    if (!open) updatePos()
                    setOpen((v) => !v)
                }}
                className={`inline-flex items-center justify-center w-6 h-6 -m-1 rounded-md text-[var(--ui-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-hover)] transition-colors shrink-0 ${className}`}
            >
                <HelpCircle size={13} strokeWidth={1.6} aria-hidden="true" />
            </button>
            {open && (
                <div
                    id={tipId}
                    ref={tipRef}
                    role="dialog"
                    aria-label={label}
                    style={{
                        top: `${pos.top}px`,
                        left: `${pos.left}px`,
                        transform: pos.above ? 'translateY(-100%)' : 'none',
                        width: '240px'
                    }}
                    className="fixed z-50 px-3 py-2 rounded-xl border border-[var(--ui-border)] bg-[var(--ui-surface)] text-[11px] leading-relaxed text-[var(--ui-text)] shadow-lg"
                    onClick={(ev) => ev.stopPropagation()}
                >
                    {text}
                </div>
            )}
        </>
    )
}
