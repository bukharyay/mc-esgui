import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, FolderTree, List, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { DataTable } from '../components/DataTable.jsx'
import { Inspector } from '../components/Inspector.jsx'
import { ItemIcon } from '../components/ItemIcon.jsx'
import { getActionIconId, getJobIconId } from '../itemIcon.js'
import { SplitHandle } from '../components/SplitHandle.jsx'
import { SyncedBadge } from '../components/SyncedBadge.jsx'
import { SegmentedTabs, StatusBadge } from '../components/ui/index.js'
import { UI_DEFAULTS, UI_LIMITS, loadViewState, saveViewState, tagStableKeys } from '../uiPrefs.js'
import { fmtMoney, fmtNum, fmtPct } from '../format.js'

const RANK_VIEW_DEFAULTS = {
    mode: 'arbitrage',
    grouped: true,
    expandedJobs: null,
    expandedActions: null,
    sort: { key: 'profit', dir: 'desc' }
}

function sortTagged(tagged, sort) {
    if (!sort?.key) return tagged
    const dir = sort.dir === 'asc' ? 1 : -1
    return tagged.slice().sort((a, b) => {
        const va = a.row?.[sort.key]
        const vb = b.row?.[sort.key]
        const ma = va == null || (typeof va === 'number' && Number.isNaN(va))
        const mb = vb == null || (typeof vb === 'number' && Number.isNaN(vb))
        if (ma && mb) return 0
        if (ma) return 1
        if (mb) return -1
        if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir
        return String(va).localeCompare(String(vb)) * dir
    })
}

function groupByJob(taggedRows, sort) {
    const groupsMap = new Map()
    for (const entry of taggedRows) {
        const job = entry.row.job || 'Unknown'
        let g = groupsMap.get(job)
        if (!g) {
            g = {
                job,
                active: Boolean(entry.row.active),
                entries: [],
                topCombined: null,
                topMoney: null,
                topXp: null
            }
            groupsMap.set(job, g)
        }
        if (entry.row.active) g.active = true
        g.entries.push(entry)
        const c = entry.row.combined_value
        const m = entry.row.job_money
        const x = entry.row.job_xp
        if (typeof c === 'number' && (g.topCombined == null || c > g.topCombined)) g.topCombined = c
        if (typeof m === 'number' && (g.topMoney == null || m > g.topMoney)) g.topMoney = m
        if (typeof x === 'number' && (g.topXp == null || x > g.topXp)) g.topXp = x
    }

    const groups = Array.from(groupsMap.values())
    for (const g of groups) {
        g.entries = sortTagged(g.entries, sort)
        const actionMap = new Map()
        for (const entry of g.entries) {
            const action = String(entry.row.action || 'other').toLowerCase()
            let ag = actionMap.get(action)
            if (!ag) {
                ag = {
                    key: `${g.job}|${action}`,
                    action,
                    entries: [],
                    topCombined: null,
                    topMoney: null,
                    topXp: null
                }
                actionMap.set(action, ag)
            }
            ag.entries.push(entry)
            const c = entry.row.combined_value
            const m = entry.row.job_money
            const x = entry.row.job_xp
            if (typeof c === 'number' && (ag.topCombined == null || c > ag.topCombined)) ag.topCombined = c
            if (typeof m === 'number' && (ag.topMoney == null || m > ag.topMoney)) ag.topMoney = m
            if (typeof x === 'number' && (ag.topXp == null || x > ag.topXp)) ag.topXp = x
        }
        g.actions = Array.from(actionMap.values()).sort((a, b) => {
            if ((b.topCombined ?? -Infinity) !== (a.topCombined ?? -Infinity)) {
                return (b.topCombined ?? -Infinity) - (a.topCombined ?? -Infinity)
            }
            return a.action.localeCompare(b.action)
        })
    }
    groups.sort((a, b) => {
        if (a.active !== b.active) return a.active ? -1 : 1
        if ((b.topCombined ?? -Infinity) !== (a.topCombined ?? -Infinity)) {
            return (b.topCombined ?? -Infinity) - (a.topCombined ?? -Infinity)
        }
        return a.job.localeCompare(b.job)
    })
    return groups
}

export function RankArbView({
    rankData,
    arbData,
    options = { includeJobs: true, activeOnly: false },
    onToggleOptions,
    inspectorPane,
    syncProps,
    isGuest = false
}) {
    const initial = useMemo(() => loadViewState('rank', RANK_VIEW_DEFAULTS), [])
    const [mode, setMode] = useState(
        initial.mode === 'rank' || initial.mode === 'arbitrage' ? initial.mode : 'arbitrage'
    )
    const [grouped, setGrouped] = useState(
        typeof initial.grouped === 'boolean' ? initial.grouped : true
    )
    const [expandedJobs, setExpandedJobs] = useState(() => (
        Array.isArray(initial.expandedJobs) ? new Set(initial.expandedJobs) : null
    ))
    const [collapsedActions, setCollapsedActions] = useState(() => (
        Array.isArray(initial.expandedActions) ? new Set(initial.expandedActions) : new Set()
    ))
    const [filterOpen, setFilterOpen] = useState(false)
    const [filterPos, setFilterPos] = useState({ top: 96, left: 12 })
    const filterBtnRef = useRef(null)
    const filterPanelRef = useRef(null)
    const [sort, setSort] = useState(() => (
        initial.sort && typeof initial.sort === 'object' && !Array.isArray(initial.sort)
            ? { key: initial.sort.key ?? null, dir: initial.sort.dir === 'asc' ? 'asc' : 'desc' }
            : { key: 'profit', dir: 'desc' }
    ))
    const [selectedKey, setSelectedKey] = useState(null)
    const { includeJobs, activeOnly } = options

    useEffect(() => {
        saveViewState('rank', {
            mode,
            grouped,
            expandedJobs: expandedJobs == null ? null : Array.from(expandedJobs),
            expandedActions: Array.from(collapsedActions),
            sort
        })
    }, [mode, grouped, expandedJobs, collapsedActions, sort])

    const switchMode = (next) => {
        setMode(next)
        setSelectedKey(null)
        setSort(next === 'arbitrage' ? { key: 'profit', dir: 'desc' } : { key: 'combined_value', dir: 'desc' })
    }

    const handleToggleInclude = () => {
        onToggleOptions?.({ includeJobs: !includeJobs, activeOnly })
    }

    const handleToggleActive = () => {
        onToggleOptions?.({ includeJobs, activeOnly: !activeOnly })
    }

    const taggedBase = useMemo(() => {
        if (mode === 'arbitrage') {
            return tagStableKeys(arbData?.items || [], (r) => r.recipe || 'recipe')
        }
        return tagStableKeys(rankData?.items || [], (r) => `${r.job}|${r.action}|${r.id}`)
    }, [mode, arbData, rankData])

    const taggedRows = useMemo(() => sortTagged(taggedBase, sort), [taggedBase, sort])
    const jobGroups = useMemo(
        () => (mode === 'rank' && grouped ? groupByJob(taggedBase, sort) : []),
        [mode, grouped, taggedBase, sort]
    )

    const effectiveExpanded = useMemo(() => {
        if (expandedJobs != null) return expandedJobs
        const active = jobGroups.filter((g) => g.active).map((g) => g.job)
        if (active.length > 0) return new Set(active)
        return jobGroups.length > 0 ? new Set([jobGroups[0].job]) : new Set()
    }, [expandedJobs, jobGroups])

    const toggleJobGroup = (job) => {
        const next = new Set(effectiveExpanded)
        if (next.has(job)) next.delete(job)
        else next.add(job)
        setExpandedJobs(next)
    }

    const toggleActionGroup = (actionKey) => {
        const next = new Set(collapsedActions)
        if (next.has(actionKey)) next.delete(actionKey)
        else next.add(actionKey)
        setCollapsedActions(next)
    }

    const allExpanded = jobGroups.length > 0 && jobGroups.every((g) => effectiveExpanded.has(g.job))
    const handleToggleAllGroups = () => {
        if (allExpanded) {
            setExpandedJobs(new Set())
        } else {
            setExpandedJobs(new Set(jobGroups.map((g) => g.job)))
            setCollapsedActions(new Set())
        }
    }

    const selectedEntry = useMemo(
        () => taggedRows.find((entry) => entry._rk === selectedKey) || null,
        [taggedRows, selectedKey]
    )
    const selected = selectedEntry?.row || null

    useEffect(() => {
        if (!filterOpen) return
        const updatePos = () => {
            const rect = filterBtnRef.current?.getBoundingClientRect()
            if (!rect) return
            const left = Math.max(8, Math.min(window.innerWidth - 264, rect.left))
            setFilterPos({ top: rect.bottom + 6, left })
        }
        updatePos()
        const onKey = (ev) => {
            if (ev.key === 'Escape') {
                setFilterOpen(false)
                filterBtnRef.current?.focus?.()
            }
        }
        const onPointer = (ev) => {
            if (filterBtnRef.current?.contains(ev.target)) return
            if (filterPanelRef.current?.contains(ev.target)) return
            setFilterOpen(false)
        }
        window.addEventListener('keydown', onKey)
        window.addEventListener('pointerdown', onPointer)
        window.addEventListener('resize', updatePos)
        return () => {
            window.removeEventListener('keydown', onKey)
            window.removeEventListener('pointerdown', onPointer)
            window.removeEventListener('resize', updatePos)
        }
    }, [filterOpen])

    useEffect(() => {
        inspectorPane?.onOpenChange?.(Boolean(selected))
    }, [selected, inspectorPane?.onOpenChange])

    const arbColumns = [
        {
            key: 'recipe',
            label: 'Resep',
            sortKey: 'recipe',
            defaultDir: 'asc',
            render: (e) => (
                <span className="inline-flex items-center gap-1.5 text-[var(--ui-text)] font-medium">
                    <ItemIcon id={e.row.output_id || e.row.recipe} size={16} />
                    <span>{e.row.recipe}</span>
                </span>
            )
        },
        { key: 'cost', label: 'Modal', sortKey: 'cost', defaultDir: 'asc', align: 'right', render: (e) => fmtMoney(e.row.cost) },
        { key: 'shop_revenue', label: 'Jual Shop', sortKey: 'shop_revenue', defaultDir: 'desc', align: 'right', render: (e) => fmtMoney(e.row.shop_revenue) },
        { key: 'job_bonus', label: 'Bonus Jobs', sortKey: 'job_bonus', defaultDir: 'desc', align: 'right', render: (e) => fmtMoney(e.row.job_bonus) },
        { key: 'job_xp', label: 'XP Job', sortKey: 'job_xp', defaultDir: 'desc', align: 'right', render: (e) => fmtNum(e.row.job_xp, 1) },
        {
            key: 'profit',
            label: 'Untung',
            sortKey: 'profit',
            defaultDir: 'desc',
            align: 'right',
            render: (e) => <span className={e.row.profit > 0 ? 'text-[var(--ui-green)]' : e.row.profit < 0 ? 'text-[var(--ui-red)]' : 'text-[var(--ui-muted)]'}>{fmtMoney(e.row.profit)}</span>
        },
        {
            key: 'roi_pct',
            label: 'ROI%',
            sortKey: 'roi_pct',
            defaultDir: 'desc',
            align: 'right',
            render: (e) => <span className={e.row.roi_pct > 0 ? 'text-[var(--ui-green)]' : e.row.roi_pct < 0 ? 'text-[var(--ui-red)]' : 'text-[var(--ui-muted)]'}>{fmtPct(e.row.roi_pct, 2)}</span>
        }
    ]

    const rankColumns = [
        { key: 'job', label: 'Job', sortKey: 'job', defaultDir: 'asc', render: (e) => <span className={e.row.active ? 'text-[var(--ui-green)]' : 'text-[var(--ui-text)]'}>{e.row.job}</span> },
        { key: 'action', label: 'Aksi', sortKey: 'action', defaultDir: 'asc', render: (e) => <span className="text-[var(--ui-muted)]">{e.row.action}</span> },
        {
            key: 'target',
            label: 'Target',
            sortKey: 'target',
            defaultDir: 'asc',
            render: (e) => (
                <span className="inline-flex items-center gap-1.5 text-[var(--ui-text)]">
                    <ItemIcon id={e.row.id || e.row.target} action={e.row.action} size={16} />
                    <span>{e.row.target}</span>
                </span>
            )
        },
        { key: 'job_money', label: 'Uang Job', sortKey: 'job_money', defaultDir: 'desc', align: 'right', render: (e) => fmtMoney(e.row.job_money) },
        { key: 'job_xp', label: 'XP', sortKey: 'job_xp', defaultDir: 'desc', align: 'right', render: (e) => fmtNum(e.row.job_xp, 1) },
        { key: 'shop_sell_unit', label: 'Jual Shop', sortKey: 'shop_sell_unit', defaultDir: 'desc', align: 'right', render: (e) => fmtMoney(e.row.shop_sell_unit) },
        { key: 'combined_value', label: 'Gabungan', sortKey: 'combined_value', defaultDir: 'desc', align: 'right', render: (e) => <span className="text-[var(--ui-text)]">{fmtMoney(e.row.combined_value)}</span> }
    ]

    const handleGroupSort = (key, defaultDir = 'desc') => {
        if (sort.key === key) {
            setSort({ key, dir: sort.dir === 'asc' ? 'desc' : 'asc' })
        } else {
            setSort({ key, dir: defaultDir })
        }
    }

    const sortIcon = (key) => {
        if (sort.key !== key) return null
        return sort.dir === 'asc'
            ? <ArrowUp size={11} strokeWidth={1.5} className="text-[var(--ui-accent)]" />
            : <ArrowDown size={11} strokeWidth={1.5} className="text-[var(--ui-accent)]" />
    }

    const oldestSyncedIso = (() => {
        const src = mode === 'arbitrage' ? arbData?.lastSyncedAt : rankData?.lastSyncedAt
        if (!src) return null
        if (!src.shop) return src.jobs || null
        if (!src.jobs) return src.shop || null
        return new Date(src.shop).getTime() <= new Date(src.jobs).getTime() ? src.shop : src.jobs
    })()

    const activeFilterCount = (mode === 'arbitrage' && !includeJobs ? 1 : 0) + (!isGuest && activeOnly ? 1 : 0)

    return (
        <div className="flex flex-1 min-h-0 overflow-hidden">
            <div className="flex flex-col flex-1 min-w-0 min-h-0">
                <div
                    className="shrink-0 px-3 bg-[var(--ui-surface)] border-b border-[var(--ui-border)] flex items-center justify-between gap-2"
                    style={{ height: 'var(--ui-subbar-h)', minHeight: 'var(--ui-subbar-h)' }}
                >
                    <div className="flex items-center gap-1.5 min-w-0">
                        <SegmentedTabs
                            size="sm"
                            ariaLabel="Mode Peringkat dan Cuan"
                            value={mode}
                            onChange={switchMode}
                            items={[
                                { id: 'arbitrage', label: 'Cuan' },
                                { id: 'rank', label: 'Peringkat' }
                            ]}
                        />
                        <button
                            ref={filterBtnRef}
                            type="button"
                            aria-label="Opsi Peringkat dan Cuan"
                            aria-expanded={filterOpen}
                            aria-haspopup="dialog"
                            onClick={() => setFilterOpen((v) => !v)}
                            title="Filter & penjelasan"
                            className={`inline-flex items-center justify-center gap-1 h-8 px-2.5 rounded-lg text-xs font-medium shrink-0 transition-colors ${
                                activeFilterCount > 0 || filterOpen
                                    ? 'bg-[var(--ui-accent)]/12 text-[var(--ui-accent)]'
                                    : 'text-[var(--ui-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-hover)]'
                            }`}
                        >
                            <SlidersHorizontal size={15} strokeWidth={1.6} aria-hidden="true" />
                            {activeFilterCount > 0 && (
                                <span className="num text-[11px] font-semibold">{activeFilterCount}</span>
                            )}
                        </button>
                    </div>

                    <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                        {mode === 'rank' && (
                            <>
                                <button
                                    type="button"
                                    aria-label={grouped ? 'Ubah ke tampilan datar' : 'Kelompokkan per job'}
                                    aria-pressed={grouped}
                                    onClick={() => setGrouped((g) => !g)}
                                    title={grouped ? 'Grup: Job (klik untuk Datar)' : 'Grup: Datar (klik untuk Job)'}
                                    className={`inline-flex items-center justify-center w-8 h-8 rounded-lg transition-colors shrink-0 ${
                                        grouped
                                            ? 'text-[var(--ui-accent)] bg-[var(--ui-hover)]'
                                            : 'text-[var(--ui-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-hover)]'
                                    }`}
                                >
                                    {grouped
                                        ? <FolderTree size={15} strokeWidth={1.6} aria-hidden="true" />
                                        : <List size={15} strokeWidth={1.6} aria-hidden="true" />
                                    }
                                </button>
                                {grouped && jobGroups.length > 0 && (
                                    <button
                                        type="button"
                                        aria-label={allExpanded ? 'Tutup semua grup' : 'Buka semua grup'}
                                        title={allExpanded ? 'Tutup semua grup' : 'Buka semua grup'}
                                        onClick={handleToggleAllGroups}
                                        className="hidden sm:inline-flex items-center justify-center w-8 h-8 rounded-lg text-[var(--ui-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-hover)] transition-colors shrink-0"
                                    >
                                        {allExpanded
                                            ? <ChevronsDownUp size={15} strokeWidth={1.6} aria-hidden="true" />
                                            : <ChevronsUpDown size={15} strokeWidth={1.6} aria-hidden="true" />
                                        }
                                    </button>
                                )}
                            </>
                        )}

                        <span className="hidden lg:inline-flex items-center gap-2 pl-2 ml-1 border-l border-[var(--ui-border)] text-[11px] num text-[var(--ui-muted)] shrink-0 whitespace-nowrap">
                            <span>{taggedRows.length} baris</span>
                            <SyncedBadge iso={oldestSyncedIso} label="Sumber terlama" />
                        </span>

                        {syncProps && (() => {
                            const allowed = syncProps.canSync ?? syncProps.isOnline
                            const runningJobs = Boolean(syncProps.syncRunning && syncProps.syncKind === 'jobs')
                            const disabled = !allowed || syncProps.syncRunning || syncProps.backendOffline
                            return (
                                <button
                                    type="button"
                                    aria-label="Sinkronkan Jobs"
                                    title={runningJobs ? 'Menyinkronkan Jobs...' : !allowed ? 'Hubungkan bot untuk sinkron' : (syncProps.bridgeReady && !syncProps.isOnline ? 'Sinkronkan Jobs via Bridge' : 'Sinkronkan Jobs')}
                                    disabled={disabled}
                                    onClick={() => syncProps.onSync?.('jobs')}
                                    className={`inline-flex items-center justify-center w-8 h-8 rounded-lg transition-colors shrink-0 disabled:opacity-40 ${
                                        runningJobs
                                            ? 'text-[var(--ui-yellow)] bg-[var(--ui-yellow)]/12'
                                            : 'text-[var(--ui-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-hover)]'
                                    }`}
                                >
                                    <RefreshCw size={15} strokeWidth={1.6} aria-hidden="true" className={runningJobs ? 'animate-spin' : ''} />
                                </button>
                            )
                        })()}
                    </div>
                </div>

                {filterOpen && (
                    <div
                        ref={filterPanelRef}
                        role="dialog"
                        aria-label="Opsi Peringkat dan Cuan"
                        style={{ top: `${filterPos.top}px`, left: `${filterPos.left}px` }}
                        className="fixed z-50 w-64 rounded-xl border border-[var(--ui-border)] bg-[var(--ui-surface)] shadow-lg p-3 space-y-3 text-xs"
                    >
                        <div className="space-y-1">
                            <div className="font-semibold text-[var(--ui-text)]">
                                {mode === 'arbitrage' ? 'Peluang Cuan (Arbitrage)' : 'Peringkat Jobs'}
                            </div>
                            <div className="text-[11px] leading-snug text-[var(--ui-muted)]">
                                {mode === 'arbitrage'
                                    ? 'Beli bahan di Shop atau crafting, lalu jual hasilnya lebih mahal. Termasuk bonus Jobs bila aktif.'
                                    : 'Urutan aksi Jobs paling menguntungkan gabungan uang job dan jual Shop.'}
                            </div>
                        </div>

                        {(mode === 'arbitrage' || !isGuest) && (
                            <div className="space-y-2 pt-2 border-t border-[var(--ui-border)]">
                                {mode === 'arbitrage' && (
                                    <label className="flex items-center justify-between gap-2 cursor-pointer text-xs text-[var(--ui-text)]">
                                        <span>Hitung bonus Jobs</span>
                                        <input
                                            type="checkbox"
                                            className="toggle toggle-xs"
                                            checked={includeJobs}
                                            onChange={handleToggleInclude}
                                        />
                                    </label>
                                )}
                                {!isGuest && (
                                    <label className="flex items-center justify-between gap-2 cursor-pointer text-xs text-[var(--ui-text)]">
                                        <span>Job aktif saja</span>
                                        <input
                                            type="checkbox"
                                            className="toggle toggle-xs"
                                            checked={activeOnly}
                                            onChange={handleToggleActive}
                                        />
                                    </label>
                                )}
                            </div>
                        )}

                        <div className="pt-2 border-t border-[var(--ui-border)] flex items-center justify-between text-[11px] text-[var(--ui-muted)]">
                            <span className="num">
                                {mode === 'rank' && grouped
                                    ? `${jobGroups.length} job / ${taggedRows.length} baris`
                                    : `${taggedRows.length} baris`}
                            </span>
                            <SyncedBadge iso={oldestSyncedIso} label="Sumber terlama" />
                        </div>
                    </div>
                )}

                {mode === 'rank' && grouped ? (
                    <div className="flex-1 min-h-0 overflow-auto">
                        <table
                            className="table table-xs table-pin-rows w-full border-collapse"
                            style={{ fontSize: 'var(--ui-font-table)' }}
                        >
                            <thead>
                                <tr style={{ height: 'var(--ui-head-h)' }}>
                                    <th style={{ padding: '0 var(--ui-cell-px)', height: 'var(--ui-head-h)' }} className="text-[11px] leading-none align-middle text-left whitespace-nowrap">
                                        Job / Aksi
                                    </th>
                                    <th
                                        style={{ padding: '0 var(--ui-cell-px)', height: 'var(--ui-head-h)' }}
                                        onClick={() => handleGroupSort('target', 'asc')}
                                        className="text-[11px] leading-none align-middle text-left whitespace-nowrap cursor-pointer select-none hover:text-[var(--ui-text)]"
                                    >
                                        <span className="inline-flex items-center gap-1">Target {sortIcon('target')}</span>
                                    </th>
                                    <th
                                        style={{ padding: '0 var(--ui-cell-px)', height: 'var(--ui-head-h)' }}
                                        onClick={() => handleGroupSort('job_money', 'desc')}
                                        className="text-[11px] leading-none align-middle text-right whitespace-nowrap cursor-pointer select-none hover:text-[var(--ui-text)]"
                                    >
                                        <span className="inline-flex items-center justify-end gap-1 w-full">Uang Job {sortIcon('job_money')}</span>
                                    </th>
                                    <th
                                        style={{ padding: '0 var(--ui-cell-px)', height: 'var(--ui-head-h)' }}
                                        onClick={() => handleGroupSort('job_xp', 'desc')}
                                        className="text-[11px] leading-none align-middle text-right whitespace-nowrap cursor-pointer select-none hover:text-[var(--ui-text)]"
                                    >
                                        <span className="inline-flex items-center justify-end gap-1 w-full">XP {sortIcon('job_xp')}</span>
                                    </th>
                                    <th
                                        style={{ padding: '0 var(--ui-cell-px)', height: 'var(--ui-head-h)' }}
                                        onClick={() => handleGroupSort('shop_sell_unit', 'desc')}
                                        className="text-[11px] leading-none align-middle text-right whitespace-nowrap cursor-pointer select-none hover:text-[var(--ui-text)]"
                                    >
                                        <span className="inline-flex items-center justify-end gap-1 w-full">Jual Shop {sortIcon('shop_sell_unit')}</span>
                                    </th>
                                    <th
                                        style={{ padding: '0 var(--ui-cell-px)', height: 'var(--ui-head-h)' }}
                                        onClick={() => handleGroupSort('combined_value', 'desc')}
                                        className="text-[11px] leading-none align-middle text-right whitespace-nowrap cursor-pointer select-none hover:text-[var(--ui-text)]"
                                    >
                                        <span className="inline-flex items-center justify-end gap-1 w-full">Gabungan {sortIcon('combined_value')}</span>
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {jobGroups.length === 0 ? (
                                    <tr>
                                        <td colSpan={6} className="text-center text-xs text-[var(--ui-muted)] py-8">
                                            Belum ada data peringkat yang cocok.
                                        </td>
                                    </tr>
                                ) : jobGroups.map((group) => {
                                    const isOpen = effectiveExpanded.has(group.job)
                                    return (
                                        <Fragment key={group.job}>
                                            <tr
                                                onClick={() => toggleJobGroup(group.job)}
                                                onKeyDown={(ev) => {
                                                    if (ev.key === 'Enter' || ev.key === ' ') {
                                                        ev.preventDefault()
                                                        toggleJobGroup(group.job)
                                                    }
                                                }}
                                                tabIndex={0}
                                                aria-expanded={isOpen}
                                                style={{ height: 'var(--ui-row-h)' }}
                                                className="cursor-pointer bg-[var(--ui-surface)]/80 hover:!bg-[var(--ui-hover)] border-l-2 border-l-transparent select-none"
                                            >
                                                <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="whitespace-nowrap">
                                                    <span className="inline-flex items-center gap-1.5 font-medium">
                                                        {isOpen
                                                            ? <ChevronDown size={14} strokeWidth={1.5} className="text-[var(--ui-muted)]" />
                                                            : <ChevronRight size={14} strokeWidth={1.5} className="text-[var(--ui-muted)]" />
                                                        }
                                                        {getJobIconId(group.job) && <ItemIcon id={getJobIconId(group.job)} size={16} />}
                                                        <span className={group.active ? 'text-[var(--ui-green)]' : 'text-[var(--ui-text)]'}>
                                                            {group.job}
                                                        </span>
                                                        {group.active && (
                                                            <StatusBadge tone="success">Aktif</StatusBadge>
                                                        )}
                                                    </span>
                                                </td>
                                                <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="num text-[11px] text-[var(--ui-muted)] whitespace-nowrap">
                                                    {group.entries.length} entries
                                                </td>
                                                <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num text-[var(--ui-muted)] whitespace-nowrap">
                                                    max {fmtMoney(group.topMoney)}
                                                </td>
                                                <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num text-[var(--ui-muted)] whitespace-nowrap">
                                                    max {fmtNum(group.topXp, 1)}
                                                </td>
                                                <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num text-[var(--ui-muted)] whitespace-nowrap">
                                                    -
                                                </td>
                                                <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num text-[var(--ui-text)] font-medium whitespace-nowrap">
                                                    max {fmtMoney(group.topCombined)}
                                                </td>
                                            </tr>
                                            {isOpen && group.actions.map((ag) => {
                                                const actionOpen = !collapsedActions.has(ag.key)
                                                return (
                                                    <Fragment key={ag.key}>
                                                        <tr
                                                            onClick={() => toggleActionGroup(ag.key)}
                                                            onKeyDown={(ev) => {
                                                                if (ev.key === 'Enter' || ev.key === ' ') {
                                                                    ev.preventDefault()
                                                                    toggleActionGroup(ag.key)
                                                                }
                                                            }}
                                                            tabIndex={0}
                                                            aria-expanded={actionOpen}
                                                            style={{ height: 'var(--ui-row-h)' }}
                                                            className="cursor-pointer bg-[var(--ui-bg)]/60 hover:!bg-[var(--ui-hover)] border-l-2 border-l-[var(--ui-accent)]/30 select-none"
                                                        >
                                                            <td
                                                                style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)', paddingLeft: '24px' }}
                                                                className="whitespace-nowrap"
                                                            >
                                                                <span className="inline-flex items-center gap-1.5">
                                                                    {actionOpen
                                                                        ? <ChevronDown size={12} strokeWidth={1.5} className="text-[var(--ui-muted)]" />
                                                                        : <ChevronRight size={12} strokeWidth={1.5} className="text-[var(--ui-muted)]" />
                                                                    }
                                                                    {getActionIconId(ag.action) && <ItemIcon id={getActionIconId(ag.action)} size={14} />}
                                                                    <span className="uppercase text-[11px] font-medium tracking-wide text-[var(--ui-accent)]">
                                                                        {ag.action}
                                                                    </span>
                                                                </span>
                                                            </td>
                                                            <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="num text-[11px] text-[var(--ui-muted)] whitespace-nowrap">
                                                                {ag.entries.length} item
                                                            </td>
                                                            <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num text-[11px] text-[var(--ui-muted)] whitespace-nowrap">
                                                                max {fmtMoney(ag.topMoney)}
                                                            </td>
                                                            <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num text-[11px] text-[var(--ui-muted)] whitespace-nowrap">
                                                                max {fmtNum(ag.topXp, 1)}
                                                            </td>
                                                            <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num text-[11px] text-[var(--ui-muted)] whitespace-nowrap">
                                                                -
                                                            </td>
                                                            <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num text-[11px] text-[var(--ui-text)] whitespace-nowrap">
                                                                max {fmtMoney(ag.topCombined)}
                                                            </td>
                                                        </tr>
                                                        {actionOpen && ag.entries.map((entry) => {
                                                            const r = entry.row
                                                            const isSelected = entry._rk === selectedKey
                                                            return (
                                                                <tr
                                                                    key={entry._rk}
                                                                    onClick={() => setSelectedKey(entry._rk)}
                                                                    aria-selected={isSelected}
                                                                    style={{ height: 'var(--ui-row-h)' }}
                                                                    className={`cursor-pointer transition-colors ${isSelected
                                                                        ? '!bg-[var(--ui-hover)] border-l-2 border-l-[var(--ui-accent)]'
                                                                        : 'border-l-2 border-l-transparent'
                                                                        }`}
                                                                >
                                                                    <td
                                                                        style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)', paddingLeft: '44px' }}
                                                                        className="text-[var(--ui-muted)] whitespace-nowrap"
                                                                    >
                                                                        {r.action}
                                                                    </td>
                                                                    <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-[var(--ui-text)] whitespace-nowrap">
                                                                        <span className="inline-flex items-center gap-1.5">
                                                                            <ItemIcon id={r.id || r.target} action={r.action} size={16} />
                                                                            <span>{r.target}</span>
                                                                        </span>
                                                                    </td>
                                                                    <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num whitespace-nowrap">
                                                                        {fmtMoney(r.job_money)}
                                                                    </td>
                                                                    <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num whitespace-nowrap">
                                                                        {fmtNum(r.job_xp, 1)}
                                                                    </td>
                                                                    <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num whitespace-nowrap">
                                                                        {fmtMoney(r.shop_sell_unit)}
                                                                    </td>
                                                                    <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num text-[var(--ui-text)] whitespace-nowrap">
                                                                        {fmtMoney(r.combined_value)}
                                                                    </td>
                                                                </tr>
                                                            )
                                                        })}
                                                    </Fragment>
                                                )
                                            })}
                                        </Fragment>
                                    )
                                })}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <DataTable
                        columns={mode === 'arbitrage' ? arbColumns : rankColumns}
                        rows={taggedRows}
                        rowKey={(entry) => entry._rk}
                        selectedKey={selectedKey}
                        onSelect={(_, k) => setSelectedKey(k)}
                        sort={sort}
                        onSortChange={setSort}
                        resetKey={`${mode}|${includeJobs}|${activeOnly}|${sort.key}|${sort.dir}`}
                        emptyText={mode === 'arbitrage' ? 'Belum ada resep peluang cuan yang cocok.' : 'Belum ada data peringkat yang cocok.'}
                        mobileCard={(e) => {
                            const r = e.row
                            if (mode === 'arbitrage') {
                                const profitCls = r.profit > 0
                                    ? 'text-[var(--ui-green)]'
                                    : r.profit < 0
                                        ? 'text-[var(--ui-red)]'
                                        : 'text-[var(--ui-muted)]'
                                return (
                                    <div className="space-y-1.5">
                                        <div className="flex items-center justify-between gap-2.5 min-w-0">
                                            <span className="inline-flex items-center gap-2 min-w-0 flex-1">
                                                <ItemIcon id={r.output_id || r.recipe} size={22} />
                                                <span className="truncate text-xs font-semibold text-[var(--ui-text)]">{r.recipe}</span>
                                            </span>
                                            <span className={`shrink-0 text-right num ${profitCls}`}>
                                                <span className="block text-xs font-semibold">{fmtMoney(r.profit)}</span>
                                                <span className="block text-[11px] opacity-85">{fmtPct(r.roi_pct, 1)}</span>
                                            </span>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] num text-[var(--ui-muted)] pl-[30px]">
                                            <span>Modal {fmtMoney(r.cost)}</span>
                                            <span>Jual {fmtMoney(r.shop_revenue)}</span>
                                            {r.job_bonus > 0 && <span className="text-[var(--ui-accent)]">+{fmtMoney(r.job_bonus)} job</span>}
                                            {r.job_xp > 0 && <span>{fmtNum(r.job_xp, 1)}xp</span>}
                                        </div>
                                    </div>
                                )
                            }
                            return (
                                <div className="space-y-1.5">
                                    <div className="flex items-center justify-between gap-2.5 min-w-0">
                                        <span className="inline-flex items-center gap-2 min-w-0 flex-1">
                                            <ItemIcon id={r.id || r.target} action={r.action} size={22} />
                                            <span className="truncate text-xs font-semibold text-[var(--ui-text)]">{r.target}</span>
                                            {r.active && <span className="w-1.5 h-1.5 rounded-full bg-[var(--ui-green)] shrink-0" aria-label="Job aktif" />}
                                        </span>
                                        <span className="shrink-0 num text-xs font-semibold text-[var(--ui-text)]">
                                            {fmtMoney(r.combined_value)}
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] num text-[var(--ui-muted)] pl-[30px]">
                                        <span className="font-sans">{r.job} / {r.action}</span>
                                        <span>Job {fmtMoney(r.job_money)}</span>
                                        <span>{fmtNum(r.job_xp, 1)}xp</span>
                                    </div>
                                </div>
                            )
                        }}
                    />
                )}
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
                        title={mode === 'arbitrage' ? selected.recipe : selected.target}
                        subtitle={mode === 'arbitrage' ? 'Rincian Peluang Cuan' : `${selected.job} / ${selected.action}`}
                        icon={
                            <ItemIcon
                                id={mode === 'arbitrage' ? (selected.output_id || selected.recipe) : (selected.id || selected.target)}
                                action={mode === 'rank' ? selected.action : null}
                                size={22}
                            />
                        }
                        width={inspectorPane?.width ?? UI_DEFAULTS.inspectorW}
                        onClose={() => setSelectedKey(null)}
                    >
                        {mode === 'arbitrage' ? (
                            <div className="space-y-1.5">
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Modal</span><span className="num text-[var(--ui-text)]">{fmtMoney(selected.cost)}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Hasil Jual Shop</span><span className="num text-[var(--ui-text)]">{fmtMoney(selected.shop_revenue)}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Bonus Jobs</span><span className="num text-[var(--ui-text)]">{fmtMoney(selected.job_bonus)}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Sumber Job</span><span className="num text-[var(--ui-muted)]">{selected.job_sources?.length ? selected.job_sources.join(', ') : '-'}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">XP Job</span><span className="num text-[var(--ui-text)]">{fmtNum(selected.job_xp, 2)}</span></div>
                                <div className="flex justify-between border-t border-[var(--ui-border)] pt-2">
                                    <span className="text-[var(--ui-muted)]">Untung</span>
                                    <span className={`num font-semibold ${selected.profit > 0 ? 'text-[var(--ui-green)]' : selected.profit < 0 ? 'text-[var(--ui-red)]' : 'text-[var(--ui-text)]'}`}>
                                        {fmtMoney(selected.profit)}
                                    </span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-[var(--ui-muted)]">ROI</span>
                                    <span className={`num font-semibold ${selected.roi_pct > 0 ? 'text-[var(--ui-green)]' : selected.roi_pct < 0 ? 'text-[var(--ui-red)]' : 'text-[var(--ui-text)]'}`}>
                                        {fmtPct(selected.roi_pct, 2)}
                                    </span>
                                </div>
                            </div>
                        ) : (
                            <div className="space-y-1.5">
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Job</span><span className="num text-[var(--ui-text)]">{selected.job} ({selected.active ? 'aktif' : 'idle'})</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Aksi</span><span className="num text-[var(--ui-text)]">{selected.action}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">ID Target</span><span className="num text-[var(--ui-muted)]">{selected.id}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Uang Job</span><span className="num text-[var(--ui-text)]">{fmtMoney(selected.job_money)}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">XP Job</span><span className="num text-[var(--ui-text)]">{fmtNum(selected.job_xp, 2)}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Jual Shop / u</span><span className="num text-[var(--ui-text)]">{fmtMoney(selected.shop_sell_unit)}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Beli Shop / u</span><span className="num text-[var(--ui-text)]">{fmtMoney(selected.shop_buy_unit)}</span></div>
                                <div className="flex justify-between border-t border-[var(--ui-border)] pt-2">
                                    <span className="text-[var(--ui-muted)]">Nilai Gabungan</span>
                                    <span className="num font-semibold text-[var(--ui-text)]">{fmtMoney(selected.combined_value)}</span>
                                </div>
                            </div>
                        )}
                    </Inspector>
                </>
            )}
        </div>
    )
}
