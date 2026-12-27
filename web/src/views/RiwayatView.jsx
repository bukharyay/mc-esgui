import { useEffect, useMemo, useState } from 'react'
import { DataTable } from '../components/DataTable.jsx'
import { ItemIcon } from '../components/ItemIcon.jsx'
import { Inspector } from '../components/Inspector.jsx'
import { SplitHandle } from '../components/SplitHandle.jsx'
import { SyncButton } from '../components/SyncButton.jsx'
import { SyncedBadge } from '../components/SyncedBadge.jsx'
import { SegmentedTabs, StatusBadge } from '../components/ui/index.js'
import { UI_DEFAULTS, UI_LIMITS, loadViewState, saveViewState } from '../uiPrefs.js'
import { fmtMoney } from '../format.js'

const RIWAYAT_DEFAULTS = { filter: 'all', query: '', sort: { key: 'dayKey', dir: 'desc' } }

function sortRows(rows, sort) {
    if (!sort?.key) return rows
    const dir = sort.dir === 'desc' ? -1 : 1
    return rows.slice().sort((a, b) => {
        if (sort.key === 'dayKey') {
            const sa = `${a.dayKey || '0000-00-00'} ${a.time || '00:00'}`
            const sb = `${b.dayKey || '0000-00-00'} ${b.time || '00:00'}`
            return sa.localeCompare(sb) * dir
        }
        const va = a?.[sort.key]
        const vb = b?.[sort.key]
        const ma = va == null || (typeof va === 'number' && Number.isNaN(va))
        const mb = vb == null || (typeof vb === 'number' && Number.isNaN(vb))
        if (ma && mb) return 0
        if (ma) return 1
        if (mb) return -1
        if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir
        return String(va).localeCompare(String(vb)) * dir
    })
}

export function RiwayatView({ data, inspectorPane, syncProps }) {
    const initial = useMemo(() => loadViewState('riwayat', RIWAYAT_DEFAULTS), [])
    const [filter, setFilter] = useState(['all', 'buy', 'sell', 'transfer'].includes(initial.filter) ? initial.filter : 'all')
    const [query, setQuery] = useState(typeof initial.query === 'string' ? initial.query : '')
    const [sort, setSort] = useState(() => (
        initial.sort && typeof initial.sort === 'object' && !Array.isArray(initial.sort)
            ? { key: initial.sort.key || 'dayKey', dir: initial.sort.dir === 'asc' ? 'asc' : 'desc' }
            : { key: 'dayKey', dir: 'desc' }
    ))
    const [selectedKey, setSelectedKey] = useState(null)

    useEffect(() => {
        saveViewState('riwayat', { filter, query, sort })
    }, [filter, query, sort])

    const rawItems = data?.items || []
    const summary = data?.summary || {
        totalBuy: 0,
        totalSell: 0,
        netCashflow: 0,
        countBuy: 0,
        countSell: 0,
        byDay: [],
        topExpenses: [],
        topIncome: []
    }

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase()
        const out = rawItems.filter((it) => {
            if (filter === 'transfer') {
                if (it.type !== 'transfer_in' && it.type !== 'transfer_out') return false
            } else if (filter !== 'all' && it.type !== filter) {
                return false
            }
            if (!q) return true
            return String(it.item || '').toLowerCase().includes(q)
                || String(it.id || '').toLowerCase().includes(q)
                || String(it.dateLabel || '').toLowerCase().includes(q)
        })
        return sortRows(out, sort)
    }, [rawItems, filter, query, sort])

    const selected = useMemo(
        () => filtered.find((it) => it.key === selectedKey) || null,
        [filtered, selectedKey]
    )

    useEffect(() => {
        inspectorPane?.onOpenChange?.(Boolean(selected))
    }, [selected, inspectorPane?.onOpenChange])

    const columns = [
        {
            key: 'dayKey',
            label: 'Tanggal',
            sortKey: 'dayKey',
            defaultDir: 'desc',
            render: (r) => <span className="num text-[var(--ui-muted)]">{r.dateLabel || r.dayKey || '-'}</span>
        },
        {
            key: 'type',
            label: 'Jenis',
            sortKey: 'type',
            defaultDir: 'asc',
            render: (r) => {
                if (r.type === 'buy') {
                    return <StatusBadge tone="danger">Beli</StatusBadge>
                }
                if (r.type === 'sell') {
                    return <StatusBadge tone="success">Jual</StatusBadge>
                }
                if (r.type === 'transfer_in') {
                    return <StatusBadge tone="accent">Masuk</StatusBadge>
                }
                return <StatusBadge tone="warning">Keluar</StatusBadge>
            }
        },
        {
            key: 'item',
            label: 'Item',
            sortKey: 'item',
            defaultDir: 'asc',
            render: (r) => (
                <span className="inline-flex items-center gap-1.5 text-[var(--ui-text)]">
                    <ItemIcon id={r.mixed ? 'chest' : r.id} size={16} />
                    <span>
                        {r.item}
                        {r.mixed && <span className="ml-1.5 text-[11px] text-[var(--ui-muted)]">[campur]</span>}
                    </span>
                </span>
            )
        },
        {
            key: 'qty',
            label: 'Jumlah',
            sortKey: 'qty',
            defaultDir: 'desc',
            align: 'right',
            render: (r) => <span className="num">{r.qty}</span>
        },
        {
            key: 'amount',
            label: 'Nominal',
            sortKey: 'amount',
            defaultDir: 'desc',
            align: 'right',
            render: (r) => (
                <span className={`num ${r.amount < 0 ? 'text-[var(--ui-red)]' : 'text-[var(--ui-green)]'}`}>
                    {r.amount < 0 ? `-${fmtMoney(Math.abs(r.amount))}` : `+${fmtMoney(r.amount)}`}
                </span>
            )
        }
    ]

    const net = Number(summary.netCashflow || 0)

    return (
        <div className="flex flex-1 min-h-0 overflow-hidden">
            <div className="flex flex-col flex-1 min-w-0 min-h-0">
                <div
                    className="shrink-0 px-3 bg-[var(--ui-surface)] border-b border-[var(--ui-border)] flex items-center justify-between gap-2 text-xs"
                    style={{ height: 'var(--ui-subbar-h)', minHeight: 'var(--ui-subbar-h)' }}
                >
                    <div className="flex items-center gap-2 min-w-0">
                        <SegmentedTabs
                            size="sm"
                            ariaLabel="Filter jenis transaksi"
                            value={filter}
                            onChange={setFilter}
                            items={[
                                { id: 'all', label: 'Semua' },
                                { id: 'buy', label: 'Beli' },
                                { id: 'sell', label: 'Jual' },
                                { id: 'transfer', label: 'Transfer' }
                            ]}
                        />

                        <input
                            type="search"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Cari item..."
                            aria-label="Cari item atau tanggal"
                            className="hidden sm:block h-8 w-44 px-2.5 bg-[var(--ui-bg)] border border-[var(--ui-border)] rounded-lg text-xs text-[var(--ui-text)] placeholder:text-[var(--ui-muted)]"
                        />
                    </div>

                    <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
                        <span className="hidden lg:inline num text-[11px] text-[var(--ui-muted)]">{filtered.length} tx</span>
                        <span className="hidden md:inline-flex">
                            <SyncedBadge iso={data?.captured_at} label="Riwayat diperbarui" />
                        </span>
                        {syncProps && <SyncButton kind="riwayat" iconOnly {...syncProps} />}
                    </div>
                </div>
                <div className="sm:hidden shrink-0 px-3 py-2 bg-[var(--ui-surface)] border-b border-[var(--ui-border)]">
                    <input
                        type="search"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Cari item atau tanggal..."
                        aria-label="Cari item atau tanggal"
                        className="w-full h-9 px-3 bg-[var(--ui-bg)] border border-[var(--ui-border)] rounded-lg text-xs text-[var(--ui-text)] placeholder:text-[var(--ui-muted)]"
                    />
                </div>

                <div className="shrink-0 grid grid-cols-3 gap-1.5 sm:gap-2 px-3 py-2 sm:py-2.5 bg-[var(--ui-bg)] border-b border-[var(--ui-border)]">
                    <div className="px-2 sm:px-3 py-1.5 sm:py-2 rounded-xl bg-[var(--ui-surface)] min-w-0">
                        <div className="text-[11px] text-[var(--ui-muted)] truncate">Beli ({summary.countBuy || 0})</div>
                        <div className="num text-[11px] sm:text-sm font-semibold text-[var(--ui-red)] mt-0.5 truncate">{fmtMoney(summary.totalBuy || 0)}</div>
                    </div>
                    <div className="px-2 sm:px-3 py-1.5 sm:py-2 rounded-xl bg-[var(--ui-surface)] min-w-0">
                        <div className="text-[11px] text-[var(--ui-muted)] truncate">Jual ({summary.countSell || 0})</div>
                        <div className="num text-[11px] sm:text-sm font-semibold text-[var(--ui-green)] mt-0.5 truncate">{fmtMoney(summary.totalSell || 0)}</div>
                    </div>
                    <div className="px-2 sm:px-3 py-1.5 sm:py-2 rounded-xl bg-[var(--ui-surface)] min-w-0">
                        <div className="text-[11px] text-[var(--ui-muted)] truncate">Bersih</div>
                        <div className={`num text-[11px] sm:text-sm font-semibold mt-0.5 truncate ${net < 0 ? 'text-[var(--ui-red)]' : 'text-[var(--ui-green)]'}`}>
                            {net < 0 ? `-${fmtMoney(Math.abs(net))}` : `+${fmtMoney(net)}`}
                        </div>
                    </div>
                </div>

                <DataTable
                    columns={columns}
                    rows={filtered}
                    rowKey={(r) => r.key}
                    selectedKey={selectedKey}
                    onSelect={(_, k) => setSelectedKey(k)}
                    sort={sort}
                    onSortChange={setSort}
                    resetKey={`${filter}|${query}|${sort.key}|${sort.dir}`}
                    emptyText="Belum ada riwayat transaksi. Jalankan sinkron untuk memuatnya."
                    mobileCard={(r) => {
                        const typeMeta = r.type === 'buy'
                            ? { label: 'Beli', cls: 'text-[var(--ui-red)]' }
                            : r.type === 'sell'
                                ? { label: 'Jual', cls: 'text-[var(--ui-green)]' }
                                : r.type === 'transfer_in'
                                    ? { label: 'Masuk', cls: 'text-[var(--ui-accent)]' }
                                    : { label: 'Keluar', cls: 'text-[var(--ui-yellow)]' }
                        return (
                            <div className="space-y-1">
                                <div className="flex items-center justify-between gap-2.5 min-w-0">
                                    <span className="inline-flex items-center gap-2 min-w-0 flex-1">
                                        <ItemIcon id={r.mixed ? 'chest' : r.id} size={22} />
                                        <span className="truncate text-xs font-semibold text-[var(--ui-text)]">
                                            {r.item}
                                            {r.mixed && <span className="ml-1 font-normal text-[11px] text-[var(--ui-muted)]">[campur]</span>}
                                        </span>
                                    </span>
                                    <span className={`shrink-0 num text-xs font-semibold ${r.amount < 0 ? 'text-[var(--ui-red)]' : 'text-[var(--ui-green)]'}`}>
                                        {r.amount < 0 ? `-${fmtMoney(Math.abs(r.amount))}` : `+${fmtMoney(r.amount)}`}
                                    </span>
                                </div>
                                <div className="flex items-center justify-between gap-2 text-[11px] pl-[30px]">
                                    <span className="num text-[var(--ui-muted)] truncate">
                                        {r.dateLabel || r.dayKey || '-'} / x{r.qty}
                                    </span>
                                    <span className={`shrink-0 font-medium ${typeMeta.cls}`}>
                                        {typeMeta.label}
                                    </span>
                                </div>
                            </div>
                        )
                    }}
                />
            </div>

            {selected && (
                <>
                    <SplitHandle
                        value={inspectorPane?.width ?? UI_DEFAULTS.inspectorW}
                        min={UI_LIMITS.inspectorMin}
                        max={UI_LIMITS.inspectorMax}
                        defaultValue={UI_DEFAULTS.inspectorW}
                        direction={-1}
                        label="Resize inspector"
                        onChange={inspectorPane?.onResize}
                    />
                    <Inspector
                        title={selected.item}
                        subtitle={`${selected.type === 'buy' ? 'Pembelian' : selected.type === 'sell' ? 'Penjualan' : selected.type === 'transfer_in' ? 'Transfer Masuk' : 'Transfer Keluar'} - ${selected.dateLabel || selected.dayKey || '-'}`}
                        icon={<ItemIcon id={selected.mixed ? 'chest' : selected.id} size={22} />}
                        width={inspectorPane?.width ?? UI_DEFAULTS.inspectorW}
                        onClose={() => setSelectedKey(null)}
                    >
                        <div className="space-y-1.5 text-xs">
                            <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Jenis</span><span className="capitalize text-[var(--ui-text)]">{selected.type === 'buy' ? 'Beli' : selected.type === 'sell' ? 'Jual' : selected.type === 'transfer_in' ? 'Transfer Masuk' : 'Transfer Keluar'}</span></div>
                            {selected.counterparty && (
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Pemain</span><span className="num text-[var(--ui-text)]">{selected.counterparty}</span></div>
                            )}
                            <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Jumlah</span><span className="num text-[var(--ui-text)]">{selected.qty}</span></div>
                            <div className="flex justify-between">
                                <span className="text-[var(--ui-muted)]">Nominal</span>
                                <span className={`num ${selected.amount < 0 ? 'text-[var(--ui-red)]' : 'text-[var(--ui-green)]'}`}>
                                    {selected.amount < 0 ? `-${fmtMoney(Math.abs(selected.amount))}` : `+${fmtMoney(selected.amount)}`}
                                </span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-[var(--ui-muted)]">Harga Satuan</span>
                                <span className="num text-[var(--ui-muted)]">{selected.qty > 0 ? fmtMoney(Math.abs(selected.amount) / selected.qty) : '-'}</span>
                            </div>
                        </div>

                        {Array.isArray(summary.byDay) && summary.byDay.length > 0 && (
                            <div className="space-y-1.5 border-t border-[var(--ui-border)] pt-3">
                                <div className="text-[11px] font-medium text-[var(--ui-muted)]">Ringkasan Harian</div>
                                {summary.byDay.slice(0, 7).map((d) => (
                                    <div key={d.dayKey} className="flex items-center justify-between text-[11px] num">
                                        <span className="text-[var(--ui-muted)]">{d.dayKey}</span>
                                        <span className={d.net < 0 ? 'text-[var(--ui-red)]' : 'text-[var(--ui-green)]'}>
                                            {d.net < 0 ? `-${fmtMoney(Math.abs(d.net))}` : `+${fmtMoney(d.net)}`}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}

                        {Array.isArray(summary.topIncome) && summary.topIncome.length > 0 && (
                            <div className="space-y-1.5 border-t border-[var(--ui-border)] pt-3">
                                <div className="text-[11px] font-medium text-[var(--ui-muted)]">Pemasukan Terbesar</div>
                                {summary.topIncome.slice(0, 5).map((r) => (
                                    <div key={r.item} className="flex items-center justify-between text-[11px] gap-2">
                                        <span className="inline-flex items-center gap-1.5 min-w-0 text-[var(--ui-text)]">
                                            <ItemIcon id={r.id || (r.item === 'Campuran' ? 'chest' : r.item)} size={14} />
                                            <span className="truncate">{r.item}</span>
                                        </span>
                                        <span className="num text-[var(--ui-green)] shrink-0">{fmtMoney(r.total)}</span>
                                    </div>
                                ))}
                            </div>
                        )}

                        {Array.isArray(summary.topExpenses) && summary.topExpenses.length > 0 && (
                            <div className="space-y-1.5 border-t border-[var(--ui-border)] pt-3">
                                <div className="text-[11px] font-medium text-[var(--ui-muted)]">Pengeluaran Terbesar</div>
                                {summary.topExpenses.slice(0, 5).map((r) => (
                                    <div key={r.item} className="flex items-center justify-between text-[11px] gap-2">
                                        <span className="inline-flex items-center gap-1.5 min-w-0 text-[var(--ui-text)]">
                                            <ItemIcon id={r.id || (r.item === 'Campuran' ? 'chest' : r.item)} size={14} />
                                            <span className="truncate">{r.item}</span>
                                        </span>
                                        <span className="num text-[var(--ui-red)] shrink-0">{fmtMoney(r.total)}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </Inspector>
                </>
            )}
        </div>
    )
}
