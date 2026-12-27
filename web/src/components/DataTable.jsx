import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react'
import { Button, EmptyState, Select } from './ui/index.js'

function isTypingTarget(target) {
    if (!target) return false
    const tag = String(target.tagName || '').toLowerCase()
    return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable
}

function renderCell(col, row, absIdx) {
    return col.render ? col.render(row, absIdx) : (row[col.key] ?? '-')
}

export function DataTable({
    columns = [],
    rows = [],
    rowKey,
    selectedKey,
    onSelect,
    sort = { key: null, dir: 'asc' },
    onSortChange,
    emptyText = 'Belum ada data.',
    pageSize = 100,
    resetKey = null,
    mobileCard = null
}) {
    const [page, setPage] = useState(0)
    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize))
    const rowRefs = useRef(new Map())
    const stateRef = useRef({ rows, rowKey, selectedKey, onSelect, pageSize, page })
    stateRef.current = { rows, rowKey, selectedKey, onSelect, pageSize, page }

    useEffect(() => {
        if (resetKey === null) return
        setPage(0)
    }, [resetKey])

    useEffect(() => {
        setPage((p) => (p >= totalPages ? totalPages - 1 : p))
    }, [totalPages])

    useEffect(() => {
        const onKeyDown = (ev) => {
            if (isTypingTarget(ev.target) || ev.ctrlKey || ev.metaKey || ev.altKey) return
            if (document.querySelector('[role="dialog"]')) return
            if (ev.key !== 'j' && ev.key !== 'k' && ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return
            const { rows: curRows, rowKey: curKeyFn, selectedKey: curSel, onSelect: curOnSelect, pageSize: curSize, page: curPage } = stateRef.current
            if (!curRows.length || !curOnSelect) return
            ev.preventDefault()
            const delta = ev.key === 'j' || ev.key === 'ArrowDown' ? 1 : -1
            const idx = curRows.findIndex((r, i) => curKeyFn(r, i) === curSel)
            const nextIdx = idx < 0
                ? 0
                : Math.max(0, Math.min(curRows.length - 1, idx + delta))
            const nextRow = curRows[nextIdx]
            const nextKey = curKeyFn(nextRow, nextIdx)
            curOnSelect(nextRow, nextKey)
            const targetPage = Math.floor(nextIdx / curSize)
            if (targetPage !== curPage) {
                setPage(targetPage)
            }
            requestAnimationFrame(() => {
                const el = rowRefs.current.get(nextKey)
                el?.scrollIntoView?.({ block: 'nearest' })
            })
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [])

    const start = page * pageSize
    const visible = rows.slice(start, start + pageSize)
    const sortableCols = columns.filter((c) => Boolean(c.sortKey && onSortChange))

    const primaryCol = columns[0] || null
    const rightCol = columns.slice(1).find((c) => c.align === 'right') || columns[1] || null
    const secondaryCols = columns
        .filter((c) => c !== primaryCol && c !== rightCol && c.label)
        .slice(0, 2)

    const handleHeaderClick = (col) => {
        if (!col.sortKey || !onSortChange) return
        if (sort.key === col.sortKey) {
            onSortChange({ key: col.sortKey, dir: sort.dir === 'asc' ? 'desc' : 'asc' })
        } else {
            onSortChange({ key: col.sortKey, dir: col.defaultDir || 'asc' })
        }
    }

    const handleMobileSortField = (ev) => {
        const k = ev.target.value
        if (!k) {
            onSortChange?.({ key: null, dir: 'asc' })
            return
        }
        const col = sortableCols.find((c) => c.sortKey === k)
        const dir = sort?.key === k ? sort.dir : (col?.defaultDir || 'asc')
        onSortChange?.({ key: k, dir })
    }

    const handleMobileSortDir = () => {
        if (!sort?.key) {
            const first = sortableCols[0]
            if (first) onSortChange?.({ key: first.sortKey, dir: first.defaultDir || 'asc' })
            return
        }
        onSortChange?.({ key: sort.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' })
    }

    return (
        <div className="flex flex-col flex-1 min-h-0">
            <div className="hidden md:block flex-1 min-h-0 overflow-auto">
                <table
                    className="table table-xs table-pin-rows w-full border-collapse"
                    style={{ fontSize: 'var(--ui-font-table)' }}
                >
                    <thead>
                        <tr style={{ height: 'var(--ui-head-h)' }}>
                            {columns.map((col) => {
                                const sortable = Boolean(col.sortKey && onSortChange)
                                const activeSort = sortable && sort.key === col.sortKey
                                return (
                                    <th
                                        key={col.key}
                                        style={{ padding: '0 var(--ui-cell-px)', height: 'var(--ui-head-h)' }}
                                        className={`text-[11px] leading-none align-middle whitespace-nowrap ${col.align === 'right' ? 'text-right' : 'text-left'} ${sortable ? 'cursor-pointer select-none hover:text-[var(--ui-text)]' : ''} ${col.className || ''}`}
                                        onClick={() => handleHeaderClick(col)}
                                    >
                                        <span className={`inline-flex items-center gap-1 ${col.align === 'right' ? 'justify-end w-full' : ''}`}>
                                            <span>{col.label}</span>
                                            {activeSort && (sort.dir === 'asc'
                                                ? <ArrowUp size={11} strokeWidth={1.6} aria-hidden="true" className="text-[var(--ui-accent)]" />
                                                : <ArrowDown size={11} strokeWidth={1.6} aria-hidden="true" className="text-[var(--ui-accent)]" />
                                            )}
                                        </span>
                                    </th>
                                )
                            })}
                        </tr>
                    </thead>
                    <tbody>
                        {visible.length === 0 ? (
                            <tr>
                                <td colSpan={columns.length} className="p-0">
                                    <EmptyState title={emptyText} />
                                </td>
                            </tr>
                        ) : visible.map((row, idx) => {
                            const absIdx = start + idx
                            const key = rowKey(row, absIdx)
                            const selected = key === selectedKey
                            return (
                                <tr
                                    key={key}
                                    ref={(el) => {
                                        if (el) rowRefs.current.set(key, el)
                                        else rowRefs.current.delete(key)
                                    }}
                                    onClick={() => onSelect?.(row, key)}
                                    aria-selected={selected}
                                    style={{ height: 'var(--ui-row-h)' }}
                                    className={`cursor-pointer transition-colors ${
                                        selected ? '!bg-[var(--ui-hover)] border-l-2 border-l-[var(--ui-accent)]' : 'border-l-2 border-l-transparent'
                                    }`}
                                >
                                    {columns.map((col) => (
                                        <td
                                            key={col.key}
                                            style={{
                                                padding: 'var(--ui-cell-py) var(--ui-cell-px)',
                                                fontSize: 'var(--ui-font-table)'
                                            }}
                                            className={`whitespace-nowrap ${col.align === 'right' ? 'text-right num' : ''} ${col.numeric ? 'num' : ''} ${col.className || ''}`}
                                        >
                                            {renderCell(col, row, absIdx)}
                                        </td>
                                    ))}
                                </tr>
                            )
                        })}
                    </tbody>
                </table>
            </div>

            <div className="md:hidden flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-2">
                {sortableCols.length > 0 && visible.length > 0 && (
                    <div className="flex items-center justify-between gap-2 pb-1">
                        <span className="num text-[11px] text-[var(--ui-muted)]">
                            {rows.length} baris
                        </span>
                        <div className="inline-flex items-center gap-1.5">
                            <Select
                                selectSize="sm"
                                value={sort?.key || ''}
                                onChange={handleMobileSortField}
                                aria-label="Pilih kolom urutan"
                                className="bg-[var(--ui-surface)]"
                            >
                                <option value="">Urutkan</option>
                                {sortableCols.map((c) => (
                                    <option key={c.sortKey} value={c.sortKey}>{c.label}</option>
                                ))}
                            </Select>
                            <Button
                                variant="secondary"
                                size="sm"
                                iconOnly
                                onClick={handleMobileSortDir}
                                aria-label={sort?.dir === 'desc' ? 'Arah urutan: menurun (klik untuk naik)' : 'Arah urutan: naik (klik untuk turun)'}
                                title={sort?.dir === 'desc' ? 'Urutan menurun' : 'Urutan naik'}
                                className="bg-[var(--ui-surface)] text-[var(--ui-accent)] shrink-0"
                            >
                                {sort?.dir === 'desc'
                                    ? <ArrowDown size={15} strokeWidth={1.7} aria-hidden="true" />
                                    : <ArrowUp size={15} strokeWidth={1.7} aria-hidden="true" />
                                }
                            </Button>
                        </div>
                    </div>
                )}

                {visible.length === 0 ? (
                    <EmptyState title={emptyText} />
                ) : visible.map((row, idx) => {
                    const absIdx = start + idx
                    const key = rowKey(row, absIdx)
                    const selected = key === selectedKey
                    if (mobileCard) {
                        return (
                            <button
                                key={key}
                                type="button"
                                onClick={() => onSelect?.(row, key)}
                                className={`w-full text-left p-3 rounded-xl border transition-colors ${
                                    selected
                                        ? 'bg-[var(--ui-hover)] border-[var(--ui-accent)]/40'
                                        : 'bg-[var(--ui-surface)] border-[var(--ui-border)] active:bg-[var(--ui-hover)]'
                                }`}
                            >
                                {mobileCard(row, absIdx, selected)}
                            </button>
                        )
                    }
                    return (
                        <button
                            key={key}
                            type="button"
                            onClick={() => onSelect?.(row, key)}
                            className={`w-full text-left px-3 py-2.5 rounded-xl border transition-colors space-y-1.5 ${
                                selected
                                    ? 'bg-[var(--ui-hover)] border-[var(--ui-accent)]/40'
                                    : 'bg-[var(--ui-surface)] border-[var(--ui-border)] active:bg-[var(--ui-hover)]'
                            }`}
                        >
                            <div className="flex items-center justify-between gap-3 min-w-0">
                                <div className="min-w-0 flex-1 text-xs font-medium text-[var(--ui-text)] truncate">
                                    {primaryCol ? renderCell(primaryCol, row, absIdx) : null}
                                </div>
                                {rightCol && (
                                    <div className="shrink-0 num text-xs font-semibold text-[var(--ui-text)]">
                                        {renderCell(rightCol, row, absIdx)}
                                    </div>
                                )}
                            </div>
                            {secondaryCols.length > 0 && (
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[var(--ui-muted)]">
                                    {secondaryCols.map((c) => (
                                        <span key={c.key} className="inline-flex items-center gap-1 min-w-0">
                                            <span>{c.label}:</span>
                                            <span className={`text-[var(--ui-text)]/85 truncate ${c.numeric || c.align === 'right' ? 'num' : ''}`}>
                                                {renderCell(c, row, absIdx)}
                                            </span>
                                        </span>
                                    ))}
                                </div>
                            )}
                        </button>
                    )
                })}
            </div>

            {rows.length > pageSize && (
                <div className="h-12 md:h-10 shrink-0 px-3 bg-[var(--ui-surface)] border-t border-[var(--ui-border)] flex items-center justify-between text-xs text-[var(--ui-muted)]">
                    <span className="num">
                        {start + 1}-{Math.min(start + pageSize, rows.length)} / {rows.length}
                    </span>
                    <div className="flex items-center gap-1.5">
                        <Button
                            variant="secondary"
                            size="sm"
                            iconOnly
                            aria-label="Halaman sebelumnya"
                            disabled={page <= 0}
                            onClick={() => setPage((p) => Math.max(0, p - 1))}
                        >
                            <ChevronLeft size={15} strokeWidth={1.6} aria-hidden="true" />
                        </Button>
                        <span className="num px-1.5 text-[11px]">
                            {page + 1} / {totalPages}
                        </span>
                        <Button
                            variant="secondary"
                            size="sm"
                            iconOnly
                            aria-label="Halaman berikutnya"
                            disabled={page >= totalPages - 1}
                            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                        >
                            <ChevronRight size={15} strokeWidth={1.6} aria-hidden="true" />
                        </Button>
                    </div>
                </div>
            )}
        </div>
    )
}
