import { useEffect, useRef, useState } from 'react'
import { clampNumber } from '../uiPrefs.js'

export function SplitHandle({
    value,
    min,
    max,
    defaultValue,
    direction = 1,
    label = 'Resize pane',
    onChange
}) {
    const [dragging, setDragging] = useState(false)
    const dragRef = useRef(null)

    useEffect(() => {
        if (!dragging) return
        document.body.classList.add('select-none', 'cursor-col-resize')
        return () => {
            document.body.classList.remove('select-none', 'cursor-col-resize')
        }
    }, [dragging])

    const handlePointerDown = (ev) => {
        if (ev.button !== 0) return
        ev.preventDefault()
        dragRef.current = { startX: ev.clientX, startValue: value }
        setDragging(true)
        ev.currentTarget.setPointerCapture?.(ev.pointerId)
    }

    const handlePointerMove = (ev) => {
        if (!dragRef.current) return
        const dx = ev.clientX - dragRef.current.startX
        const next = clampNumber(dragRef.current.startValue + dx * direction, min, max, defaultValue)
        onChange?.(next)
    }

    const endDrag = (ev) => {
        if (!dragRef.current) return
        dragRef.current = null
        setDragging(false)
        try { ev.currentTarget.releasePointerCapture?.(ev.pointerId) } catch (_) {}
    }

    const handleKeyDown = (ev) => {
        const step = ev.shiftKey ? 24 : 8
        let next = null
        if (ev.key === 'ArrowRight') next = value + step * direction
        else if (ev.key === 'ArrowLeft') next = value - step * direction
        else if (ev.key === 'Home') next = min
        else if (ev.key === 'End') next = max
        if (next == null) return
        ev.preventDefault()
        onChange?.(clampNumber(next, min, max, defaultValue))
    }

    return (
        <div
            role="separator"
            aria-orientation="vertical"
            aria-label={label}
            aria-valuenow={Math.round(value)}
            aria-valuemin={min}
            aria-valuemax={max}
            tabIndex={0}
            title={`${label} (double-click to reset)`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onDoubleClick={() => onChange?.(defaultValue)}
            onKeyDown={handleKeyDown}
            className="hidden md:flex shrink-0 w-[6px] -mx-[3px] z-10 items-center justify-center cursor-col-resize group select-none"
        >
            <div
                className={`h-full w-px transition-colors ${
                    dragging
                        ? 'bg-[var(--ui-accent)]'
                        : 'bg-[var(--ui-border)] group-hover:bg-[var(--ui-accent)] group-focus-visible:bg-[var(--ui-accent)]'
                }`}
            />
        </div>
    )
}
