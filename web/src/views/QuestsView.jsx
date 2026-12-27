import { useEffect, useMemo, useState } from 'react'
import { DataTable } from '../components/DataTable.jsx'
import { Inspector } from '../components/Inspector.jsx'
import { ItemIcon } from '../components/ItemIcon.jsx'
import { getJobIconId } from '../itemIcon.js'
import { SplitHandle } from '../components/SplitHandle.jsx'
import { SyncButton } from '../components/SyncButton.jsx'
import { SyncedBadge } from '../components/SyncedBadge.jsx'
import { HelperTip, SegmentedTabs, StatusBadge } from '../components/ui/index.js'
import { UI_DEFAULTS, UI_LIMITS, loadViewState, saveViewState } from '../uiPrefs.js'
import { fmtMoney, fmtNum } from '../format.js'

const QUESTS_VIEW_DEFAULTS = { mode: 'jobs', sort: { key: 'estimated_value', dir: 'desc' } }

function sortLocally(rows, sort) {
    if (!sort?.key) return rows
    const dir = sort.dir === 'desc' ? -1 : 1
    return rows.slice().sort((a, b) => {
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

function parseProgressPct(progress) {
    const m = String(progress || '').match(/(\d+)\s*\/\s*(\d+)/)
    if (!m) return null
    const done = Number(m[1])
    const total = Number(m[2])
    if (!total || total <= 0) return null
    return Math.max(0, Math.min(100, Math.round((done / total) * 100)))
}

export function QuestsView({ data, inspectorPane, syncProps, isGuest = false }) {
    const initial = useMemo(() => loadViewState('quests', QUESTS_VIEW_DEFAULTS), [])
    const [mode, setMode] = useState(initial.mode === 'server' ? 'server' : 'jobs')
    const [selectedKey, setSelectedKey] = useState(null)
    const [sort, setSort] = useState(() => (
        initial.sort && typeof initial.sort === 'object' && !Array.isArray(initial.sort)
            ? { key: initial.sort.key || 'estimated_value', dir: initial.sort.dir === 'asc' ? 'asc' : 'desc' }
            : { key: 'estimated_value', dir: 'desc' }
    ))
    const rawQuests = data?.quests || []
    const quests = useMemo(() => sortLocally(rawQuests, sort), [rawQuests, sort])
    const serverQuests = useMemo(() => data?.serverQuests?.quests || [], [data])
    const serverCategoryIcons = useMemo(() => {
        const map = new Map()
        for (const cat of data?.serverQuests?.categories || []) {
            if (!cat?.id) continue
            if (cat.name) map.set(String(cat.name).trim().toLowerCase(), cat.id)
            if (cat.key) map.set(String(cat.key).trim().toLowerCase(), cat.id)
        }
        return map
    }, [data])
    const getServerQuestIcon = (q) => {
        const catIcon = serverCategoryIcons.get(String(q?.category || '').trim().toLowerCase()) || 'book'
        const rawId = String(q?.id || '').trim()
        if (!rawId || /\d$/.test(rawId)) return catIcon
        return rawId
    }

    useEffect(() => {
        saveViewState('quests', { mode, sort })
    }, [mode, sort])

    useEffect(() => {
        setSelectedKey(null)
    }, [mode])

    const selected = useMemo(() => {
        if (mode === 'server') {
            return serverQuests.find((q, i) => `sq-${q.category || ''}-${q.slot ?? i}-${q.name || ''}` === selectedKey) || null
        }
        return quests.find((q, i) => `${q.slot ?? i}-${q.job || ''}-${q.title || ''}` === selectedKey) || null
    }, [mode, quests, serverQuests, selectedKey])

    useEffect(() => {
        inspectorPane?.onOpenChange?.(Boolean(selected))
    }, [selected, inspectorPane?.onOpenChange])

    const baseColumns = [
        {
            key: 'job',
            label: 'Job',
            sortKey: 'job',
            defaultDir: 'asc',
            render: (q) => {
                const jobIcon = getJobIconId(q.job)
                return (
                    <span className="inline-flex items-center gap-1.5 text-[var(--ui-text)] font-medium">
                        {jobIcon && <ItemIcon id={jobIcon} size={16} />}
                        <span>{q.job || '-'}</span>
                    </span>
                )
            }
        },
        {
            key: 'title',
            label: 'Quest',
            sortKey: 'title',
            defaultDir: 'asc',
            render: (q) => (
                <span className="inline-flex items-center gap-1.5">
                    <span className={!isGuest && q.completed ? 'text-[var(--ui-green)]' : 'text-[var(--ui-text)]'}>
                        {q.title || q.name || '-'}
                    </span>
                    {!isGuest && q.completed && (
                        <StatusBadge tone="success" numeric>Selesai</StatusBadge>
                    )}
                </span>
            )
        },
        ...(!isGuest ? [{
            key: 'progress',
            label: 'Progres',
            align: 'right',
            render: (q) => {
                const pct = q.completed ? 100 : parseProgressPct(q.progress)
                return (
                    <span className="inline-flex flex-col items-end gap-0.5 num">
                        <span>{q.progress || (q.completed ? 'Selesai' : '-')}</span>
                        {pct != null && (
                            <span className="block w-14 h-1 rounded-full bg-[var(--ui-border)] overflow-hidden">
                                <span
                                    style={{ width: `${pct}%` }}
                                    className={`block h-full ${q.completed ? 'bg-[var(--ui-green)]' : 'bg-[var(--ui-accent)]'}`}
                                />
                            </span>
                        )}
                    </span>
                )
            }
        }] : []),
        {
            key: 'estimated_value',
            label: 'Estimasi ($)',
            sortKey: 'estimated_value',
            defaultDir: 'desc',
            align: 'right',
            render: (q) => <span className="num text-[var(--ui-green)]">{q.estimated_value != null ? fmtMoney(q.estimated_value) : '-'}</span>
        },
        {
            key: 'remaining_job_xp',
            label: isGuest ? 'XP' : 'Sisa XP',
            sortKey: 'remaining_job_xp',
            defaultDir: 'desc',
            align: 'right',
            render: (q) => <span className="num text-[var(--ui-accent)]">{q.remaining_job_xp != null ? fmtNum(q.remaining_job_xp, 1) : '-'}</span>
        },
        { key: 'tier', label: 'Tier', sortKey: 'tier', defaultDir: 'asc', className: 'hidden sm:table-cell', render: (q) => <span className="text-[var(--ui-muted)]">{q.tier || '-'}</span> },
        { key: 'reward', label: 'Hadiah', className: 'hidden md:table-cell', render: (q) => <span className="num text-[var(--ui-muted)]">{q.reward || '-'}</span> },
        { key: 'resetIn', label: 'Reset', className: 'hidden lg:table-cell', render: (q) => <span className="num text-[var(--ui-muted)]">{q.resetIn || '-'}</span> },
        ...(!isGuest ? [{ key: 'skipsLeft', label: 'Lewati', align: 'right', render: (q) => q.skipsLeft ?? '-' }] : [])
    ]
    const columns = baseColumns

    const serverColumns = [
        { key: 'category', label: 'Kategori', render: (q) => <span className="text-[var(--ui-text)] font-medium">{q.category || '-'}</span> },
        {
            key: 'name',
            label: 'Quest',
            render: (q) => (
                <span className="inline-flex items-center gap-1.5">
                    <ItemIcon id={getServerQuestIcon(q)} size={16} />
                    <span className={q.locked ? 'text-[var(--ui-muted)]' : 'text-[var(--ui-text)]'}>{q.name || '-'}</span>
                </span>
            )
        },
        {
            key: 'status',
            label: 'Status',
            render: (q) => q.locked
                ? <StatusBadge tone="danger">Terkunci</StatusBadge>
                : <span className="text-[11px] font-medium text-[var(--ui-green)]">Tersedia</span>
        },
        {
            key: 'reward_num',
            label: 'Hadiah ($)',
            align: 'right',
            render: (q) => <span className="num text-[var(--ui-green)]">{q.reward_num != null ? fmtMoney(q.reward_num) : (q.reward || '-')}</span>
        },
        {
            key: 'description',
            label: 'Detail',
            className: 'hidden md:table-cell',
            render: (q) => <span className="text-[var(--ui-muted)] truncate max-w-xs block">{q.locked ? (q.requirement || '-') : (q.description || '-')}</span>
        }
    ]

    const objEvalList = Array.isArray(selected?.objectives_eval) ? selected.objectives_eval : []

    return (
        <div className="flex flex-1 min-h-0 overflow-hidden">
            <div className="flex flex-col flex-1 min-w-0 min-h-0">
                <div
                    className="shrink-0 px-3 bg-[var(--ui-surface)] border-b border-[var(--ui-border)] flex items-center justify-between gap-2 text-xs text-[var(--ui-muted)]"
                    style={{ height: 'var(--ui-subbar-h)', minHeight: 'var(--ui-subbar-h)' }}
                >
                    <SegmentedTabs
                        size="sm"
                        ariaLabel="Jenis Quests"
                        value={mode}
                        onChange={setMode}
                        items={[
                            { id: 'jobs', label: 'Jobs' },
                            { id: 'server', label: 'Server' }
                        ]}
                    />
                    <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
                        {isGuest && mode === 'jobs' && (
                            <span className="hidden lg:inline text-[11px] text-[var(--ui-muted)]">Katalog publik</span>
                        )}
                        <span className="hidden sm:inline num text-[11px]">{mode === 'server' ? serverQuests.length : quests.length} quest</span>
                        <span className="hidden md:inline-flex">
                            <SyncedBadge
                                iso={mode === 'server' ? data?.serverQuests?.captured_at : (data?.raw?.captured_at || null)}
                                label={mode === 'server' ? 'Server quests diperbarui' : 'Jobs quests diperbarui'}
                            />
                        </span>
                        {syncProps && <SyncButton kind="quests" iconOnly {...syncProps} />}
                    </div>
                </div>

                {mode === 'server' ? (
                    <DataTable
                        columns={serverColumns}
                        rows={serverQuests}
                        rowKey={(q, i) => `sq-${q.category || ''}-${q.slot ?? i}-${q.name || ''}`}
                        selectedKey={selectedKey}
                        onSelect={(_, k) => setSelectedKey(k)}
                        emptyText="Belum ada data Server Quests. Jalankan sinkron untuk memuatnya."
                        mobileCard={(q) => (
                            <div className="space-y-1">
                                <div className="flex items-center justify-between gap-2.5 min-w-0">
                                    <span className="inline-flex items-center gap-2 min-w-0 flex-1">
                                        <ItemIcon id={getServerQuestIcon(q)} size={22} />
                                        <span className={`truncate text-xs font-semibold ${q.locked ? 'text-[var(--ui-muted)]' : 'text-[var(--ui-text)]'}`}>
                                            {q.name || '-'}
                                        </span>
                                    </span>
                                    <span className="shrink-0 num text-xs font-semibold text-[var(--ui-green)]">
                                        {q.reward_num != null ? fmtMoney(q.reward_num) : (q.reward || '-')}
                                    </span>
                                </div>
                                <div className="flex items-center justify-between gap-2 text-[11px] pl-[30px]">
                                    <span className="text-[var(--ui-muted)] truncate">{q.category || '-'}</span>
                                    <span className={`shrink-0 font-medium ${q.locked ? 'text-[var(--ui-red)]' : 'text-[var(--ui-green)]'}`}>
                                        {q.locked ? 'Terkunci' : 'Tersedia'}
                                    </span>
                                </div>
                            </div>
                        )}
                    />
                ) : (
                    <DataTable
                        columns={columns}
                        rows={quests}
                        rowKey={(q, i) => `${q.slot ?? i}-${q.job || ''}-${q.title || ''}`}
                        selectedKey={selectedKey}
                        onSelect={(_, k) => setSelectedKey(k)}
                        sort={sort}
                        onSortChange={setSort}
                        resetKey={`${sort.key}|${sort.dir}`}
                        emptyText="Belum ada data Jobs Quests. Jalankan sinkron untuk memuatnya."
                        mobileCard={(q) => {
                            const jobIcon = getJobIconId(q.job)
                            const pct = q.completed ? 100 : parseProgressPct(q.progress)
                            return (
                                <div className="space-y-1.5">
                                    <div className="flex items-center justify-between gap-2.5 min-w-0">
                                        <span className="inline-flex items-center gap-2 min-w-0 flex-1">
                                            {jobIcon && <ItemIcon id={jobIcon} size={22} />}
                                            <span className={`truncate text-xs font-semibold ${!isGuest && q.completed ? 'text-[var(--ui-green)]' : 'text-[var(--ui-text)]'}`}>
                                                {q.title || q.name || '-'}
                                            </span>
                                        </span>
                                        <span className="shrink-0 num text-xs font-semibold text-[var(--ui-green)]">
                                            {q.estimated_value != null ? fmtMoney(q.estimated_value) : '-'}
                                        </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2.5 text-[11px] text-[var(--ui-muted)] pl-[30px]">
                                        <span className="flex items-center gap-2 min-w-0 flex-1">
                                            <span className="truncate">{q.job || '-'}{q.tier ? ` / ${q.tier}` : ''}</span>
                                            {!isGuest && pct != null && (
                                                <span className="w-12 h-1.5 rounded-full bg-[var(--ui-border)] overflow-hidden shrink-0">
                                                    <span
                                                        style={{ width: `${pct}%` }}
                                                        className={`block h-full ${q.completed ? 'bg-[var(--ui-green)]' : 'bg-[var(--ui-accent)]'}`}
                                                    />
                                                </span>
                                            )}
                                        </span>
                                        <span className="shrink-0 num text-[var(--ui-accent)]">
                                            {!isGuest && q.completed
                                                ? <span className="text-[var(--ui-green)] font-medium">Selesai</span>
                                                : q.remaining_job_xp != null
                                                    ? `${fmtNum(q.remaining_job_xp, 1)}xp`
                                                    : '-'}
                                        </span>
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
                    {mode === 'server' ? (
                        <Inspector
                            title={selected.name || 'Quest'}
                            subtitle={`${selected.category || ''} - ${selected.locked ? 'Terkunci' : 'Tersedia'}`}
                            icon={<ItemIcon id={getServerQuestIcon(selected)} size={22} />}
                            width={inspectorPane?.width ?? UI_DEFAULTS.inspectorW}
                            onClose={() => setSelectedKey(null)}
                        >
                            <div className="space-y-1.5 text-xs">
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Kategori</span><span className="text-[var(--ui-text)]">{selected.category || '-'}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Status</span><span className={selected.locked ? 'text-[var(--ui-red)]' : 'text-[var(--ui-green)]'}>{selected.locked ? 'Terkunci' : 'Tersedia'}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Hadiah</span><span className="num text-[var(--ui-green)]">{selected.reward_num != null ? fmtMoney(selected.reward_num) : (selected.reward || '-')}</span></div>
                            </div>
                            {selected.description && (
                                <div className="space-y-1 border-t border-[var(--ui-border)] pt-3">
                                    <div className="text-[11px] font-medium text-[var(--ui-muted)]">Deskripsi</div>
                                    <div className="text-[11px] text-[var(--ui-text)] leading-relaxed">{selected.description}</div>
                                </div>
                            )}
                            {selected.requirement && (
                                <div className="space-y-1 border-t border-[var(--ui-border)] pt-3">
                                    <div className="text-[11px] font-medium text-[var(--ui-muted)]">Syarat</div>
                                    <div className="text-[11px] text-[var(--ui-yellow)] leading-relaxed">{selected.requirement}</div>
                                </div>
                            )}
                        </Inspector>
                    ) : (
                        <Inspector
                            title={selected.title || selected.job || 'Quest'}
                            subtitle={`${selected.job || ''}${selected.completed ? ' - Selesai' : ''}`}
                            icon={getJobIconId(selected.job) ? <ItemIcon id={getJobIconId(selected.job)} size={22} /> : null}
                            width={inspectorPane?.width ?? UI_DEFAULTS.inspectorW}
                            onClose={() => setSelectedKey(null)}
                        >
                            <div className="grid grid-cols-2 gap-2">
                                <div className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70">
                                    <div className="flex items-center gap-1 text-[11px] text-[var(--ui-muted)]">
                                        <span>Estimasi ($)</span>
                                        <HelperTip
                                            label="Penjelasan Estimasi Hadiah"
                                            text="Perkiraan nilai total uang dari hadiah quest ditambah hasil job dan jual ke Shop (EV)."
                                        />
                                    </div>
                                    <div className="num text-sm font-semibold text-[var(--ui-green)] mt-0.5">{selected.estimated_value != null ? fmtMoney(selected.estimated_value) : '-'}</div>
                                </div>
                                <div className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70">
                                    <div className="text-[11px] text-[var(--ui-muted)]">{isGuest ? 'Total XP' : 'Sisa XP'}</div>
                                    <div className="num text-sm font-semibold text-[var(--ui-accent)] mt-0.5">{selected.remaining_job_xp != null ? fmtNum(selected.remaining_job_xp, 1) : '-'}</div>
                                </div>
                            </div>

                            <div className="space-y-1.5 border-t border-[var(--ui-border)] pt-3">
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Hadiah ($)</span><span className="num text-[var(--ui-green)]">{selected.reward_num != null ? fmtMoney(selected.reward_num) : (selected.reward || '-')}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Sisa Uang Job</span><span className="num text-[var(--ui-text)]">{selected.remaining_job_money != null ? fmtMoney(selected.remaining_job_money) : '-'}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Sisa Jual Shop</span><span className="num text-[var(--ui-text)]">{selected.remaining_shop_sell != null ? fmtMoney(selected.remaining_shop_sell) : '-'}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Cakupan Data</span><span className="num text-[var(--ui-muted)]">Job {selected.job_coverage_pct ?? 0}% / Shop {selected.shop_coverage_pct ?? 0}%</span></div>
                                <div className="text-[11px] text-[var(--ui-muted)] leading-snug">
                                    Estimasi langsung: item yang tidak ada di /shop dihitung $0.
                                </div>
                            </div>

                            <div className="space-y-1.5 border-t border-[var(--ui-border)] pt-3">
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Job</span><span className="num text-[var(--ui-text)]">{selected.job || '-'}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Tier</span><span className="num text-[var(--ui-text)]">{selected.tier || '-'}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Progres</span><span className="num text-[var(--ui-text)]">{selected.progress || (selected.completed ? 'Selesai' : '-')}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Waktu Reset</span><span className="num text-[var(--ui-text)]">{selected.resetIn || '-'}</span></div>
                                {!isGuest && (
                                    <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Sisa Lewati</span><span className="num text-[var(--ui-text)]">{selected.skipsLeft ?? '-'}</span></div>
                                )}
                            </div>

                            {objEvalList.length > 0 ? (
                                <div className="space-y-2 border-t border-[var(--ui-border)] pt-3">
                                    <div className="text-[11px] font-medium text-[var(--ui-muted)]">Rincian Objektif</div>
                                    {objEvalList.map((o, i) => (
                                        <div key={i} className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70 space-y-1 text-[11px]">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="inline-flex items-center gap-1.5 min-w-0 text-[var(--ui-text)]">
                                                    <ItemIcon id={o.id || o.target} action={o.action} size={16} />
                                                    <span className="truncate">{o.raw}</span>
                                                </span>
                                                <span className="num text-[var(--ui-muted)] shrink-0">sisa {o.remaining}</span>
                                            </div>
                                            <div className="flex justify-between num text-[11px] text-[var(--ui-muted)]">
                                                <span>Job {o.job_matched ? fmtMoney(o.remaining_job_money) : 'n/a'}</span>
                                                <span>XP {o.job_matched ? fmtNum(o.remaining_job_xp, 1) : 'n/a'}</span>
                                                <span>Shop {o.shop_matched ? fmtMoney(o.remaining_shop_sell) : '$0'}</span>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            ) : Array.isArray(selected.objectives) && selected.objectives.length > 0 && (
                                <div className="space-y-1.5 border-t border-[var(--ui-border)] pt-3">
                                    <div className="text-[11px] font-medium text-[var(--ui-muted)]">Objektif</div>
                                    {selected.objectives.map((o, i) => (
                                        <div key={i} className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70 num text-[11px] text-[var(--ui-text)]">
                                            {typeof o === 'string' ? o : JSON.stringify(o)}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </Inspector>
                    )}
                </>
            )}
        </div>
    )
}
