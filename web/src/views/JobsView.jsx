import { useEffect, useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { DataTable } from '../components/DataTable.jsx'
import { Inspector } from '../components/Inspector.jsx'
import { ItemIcon } from '../components/ItemIcon.jsx'
import { SplitHandle } from '../components/SplitHandle.jsx'
import { SyncButton } from '../components/SyncButton.jsx'
import { SyncedBadge } from '../components/SyncedBadge.jsx'
import { HelperTip, StatusBadge } from '../components/ui/index.js'
import { UI_DEFAULTS, UI_LIMITS, loadViewState, saveViewState } from '../uiPrefs.js'

const PAYOUT_PREVIEW = 60
const JOBS_VIEW_DEFAULTS = { sort: { key: 'active', dir: 'desc' } }

export function JobsView({ data, inspectorPane, syncProps, isGuest = false }) {
    const initial = useMemo(() => loadViewState('jobs', JOBS_VIEW_DEFAULTS), [])
    const [selectedKey, setSelectedKey] = useState(null)
    const [showAllPayouts, setShowAllPayouts] = useState(false)
    const [activeJobsOpen, setActiveJobsOpen] = useState(false)
    const [payoutQuery, setPayoutQuery] = useState('')
    const [sort, setSort] = useState(() => (
        initial.sort && typeof initial.sort === 'object' && !Array.isArray(initial.sort)
            ? { key: initial.sort.key || 'active', dir: initial.sort.dir === 'asc' ? 'asc' : 'desc' }
            : { key: 'active', dir: 'desc' }
    ))

    useEffect(() => {
        saveViewState('jobs', { sort })
    }, [sort])

    const jobsInfo = data?.jobsInfo?.jobs || {}
    const statsMap = data?.jobsStats?.stats || {}
    const bonusesMap = data?.jobsStats?.bonuses || {}
    const jobsPoints = data?.jobsStats?.points || null
    const rawLimit = data?.jobsStats?.limit
    const limitEnabled = typeof rawLimit === 'object' && rawLimit !== null ? Boolean(rawLimit.enabled) : false
    const limitText = typeof rawLimit === 'string' ? rawLimit : (rawLimit?.message || '')
    const catalogList = data?.jobsCatalog?.jobs_list || []

    useEffect(() => {
        setShowAllPayouts(false)
        setPayoutQuery('')
    }, [selectedKey])

    const rows = useMemo(() => {
        const list = Object.entries(jobsInfo).map(([name, info]) => {
            const cat = catalogList.find((c) => String(c.name || '').toLowerCase() === name.toLowerCase())
            const st = statsMap[name] || null
            const actions = Object.entries(info?.actions || {})
            const payoutCount = actions.reduce((acc, [, a]) => acc + (a?.payouts?.length || 0), 0)
            return {
                name,
                iconId: cat?.id || '',
                active: Boolean(info?.active),
                level: st?.level ?? null,
                xp: st?.xp ?? null,
                maxXp: st?.maxXp ?? null,
                actionCount: actions.length,
                payoutCount,
                actions: info?.actions || {},
                lore: cat?.lore || []
            }
        })
        const dir = sort.dir === 'desc' ? -1 : 1
        return list.sort((a, b) => {
            const va = a[sort.key]
            const vb = b[sort.key]
            const ma = va == null || (typeof va === 'number' && Number.isNaN(va))
            const mb = vb == null || (typeof vb === 'number' && Number.isNaN(vb))
            if (typeof va === 'boolean' && typeof vb === 'boolean') return ((va ? 1 : 0) - (vb ? 1 : 0)) * dir
            if (ma && mb) return 0
            if (ma) return 1
            if (mb) return -1
            if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir
            return String(va).localeCompare(String(vb)) * dir
        })
    }, [jobsInfo, statsMap, catalogList, sort])

    const activeJobs = rows.filter((r) => r.active)
    const selected = rows.find((r) => r.name === selectedKey) || null

    useEffect(() => {
        inspectorPane?.onOpenChange?.(Boolean(selected))
    }, [selected, inspectorPane?.onOpenChange])

    const renderJobCell = (r) => (
        <span className="inline-flex items-center gap-1.5 text-[var(--ui-text)] font-medium">
            {r.iconId && <ItemIcon id={r.iconId} size={16} />}
            <span>{r.name}</span>
        </span>
    )

    const columns = isGuest
        ? [
            { key: 'name', label: 'Job', sortKey: 'name', defaultDir: 'asc', render: renderJobCell },
            { key: 'actionCount', label: 'Aksi', sortKey: 'actionCount', defaultDir: 'desc', align: 'right' },
            { key: 'payoutCount', label: 'Daftar Bayaran', sortKey: 'payoutCount', defaultDir: 'desc', align: 'right' }
        ]
        : [
            { key: 'name', label: 'Job', sortKey: 'name', defaultDir: 'asc', render: renderJobCell },
            {
                key: 'active',
                label: 'Status',
                sortKey: 'active',
                defaultDir: 'desc',
                render: (r) => r.active
                    ? <StatusBadge tone="success">Aktif</StatusBadge>
                    : <span className="text-[var(--ui-muted)]">idle</span>
            },
            {
                key: 'level',
                label: 'Level / XP',
                sortKey: 'level',
                defaultDir: 'desc',
                numeric: true,
                render: (r) => r.level != null ? `Lv.${r.level} (${r.xp}/${r.maxXp}xp)` : '-'
            },
            { key: 'actionCount', label: 'Aksi', sortKey: 'actionCount', defaultDir: 'desc', align: 'right' },
            { key: 'payoutCount', label: 'Bayaran', sortKey: 'payoutCount', defaultDir: 'desc', align: 'right' }
        ]

    return (
        <div className="flex flex-1 min-h-0 overflow-hidden">
            <div className="flex flex-col flex-1 min-w-0 min-h-0">
                <div
                    className="shrink-0 px-3 bg-[var(--ui-surface)] border-b border-[var(--ui-border)] flex items-center justify-between gap-2 text-xs"
                    style={{ height: 'var(--ui-subbar-h)', minHeight: 'var(--ui-subbar-h)' }}
                >
                    <div className="flex items-center gap-2 min-w-0">
                        {isGuest ? (
                            <span className="text-[var(--ui-muted)] truncate">Bayaran publik Jobs</span>
                        ) : (
                            <>
                                <span className="hidden md:inline text-[var(--ui-muted)] truncate">
                                    Aktif:{' '}
                                    {activeJobs.length === 0 ? (
                                        '-'
                                    ) : (
                                        <span className="text-[var(--ui-text)] font-medium">
                                            {activeJobs.map((j) => `${j.name}${j.level != null ? ` Lv.${j.level}` : ''}`).join(', ')}
                                        </span>
                                    )}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setActiveJobsOpen((v) => !v)}
                                    aria-expanded={activeJobsOpen}
                                    className="md:hidden inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[var(--ui-bg)] border border-[var(--ui-border)] text-xs font-medium text-[var(--ui-text)] shrink-0"
                                >
                                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${activeJobs.length > 0 ? 'bg-[var(--ui-green)]' : 'bg-[var(--ui-muted)]/60'}`} aria-hidden="true" />
                                    <span className="num">{activeJobs.length} Job Aktif</span>
                                </button>
                            </>
                        )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                        {jobsPoints?.current != null && (
                            <span
                                className="num text-[11px] text-[var(--ui-accent)] whitespace-nowrap"
                                title={jobsPoints.total != null ? `Total terkumpul: ${jobsPoints.total}` : 'Poin Jobs'}
                            >
                                Poin {Number(jobsPoints.current).toLocaleString('en-US', { maximumFractionDigits: 1 })}
                            </span>
                        )}
                        <span className="hidden md:inline-flex">
                            <SyncedBadge
                                iso={isGuest ? data?.jobsInfo?.collected_at : (data?.jobsStats?.captured_at || data?.jobsInfo?.collected_at)}
                                label="Jobs diperbarui"
                            />
                        </span>
                        {syncProps && <SyncButton kind="jobs" iconOnly {...syncProps} />}
                    </div>
                </div>
                {activeJobsOpen && !isGuest && (
                    <div className="md:hidden shrink-0 px-3 py-2 bg-[var(--ui-bg)] border-b border-[var(--ui-border)] flex flex-wrap gap-1.5">
                        {activeJobs.length === 0 ? (
                            <span className="text-[11px] text-[var(--ui-muted)]">Belum ada job aktif.</span>
                        ) : activeJobs.map((j) => (
                            <button
                                key={j.name}
                                type="button"
                                onClick={() => { setSelectedKey(j.name); setActiveJobsOpen(false) }}
                                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-[var(--ui-surface)] border border-[var(--ui-border)] text-[11px] font-medium text-[var(--ui-text)]"
                            >
                                {j.iconId && <ItemIcon id={j.iconId} size={14} />}
                                <span>{j.name}</span>
                                {j.level != null && <span className="num text-[var(--ui-green)]">Lv.{j.level}</span>}
                            </button>
                        ))}
                    </div>
                )}
                {limitText && (
                    <div
                        className={`shrink-0 px-3 py-1.5 border-b border-[var(--ui-border)] text-[11px] num ${
                            limitEnabled
                                ? 'bg-[var(--ui-yellow)]/8 text-[var(--ui-yellow)]'
                                : 'bg-[var(--ui-bg)] text-[var(--ui-muted)]'
                        }`}
                        title={limitText}
                    >
                        {limitText}
                    </div>
                )}

                <DataTable
                    columns={columns}
                    rows={rows}
                    rowKey={(r) => r.name}
                    selectedKey={selectedKey}
                    onSelect={(_, k) => setSelectedKey(k)}
                    sort={sort}
                    onSortChange={setSort}
                    resetKey={`${sort.key}|${sort.dir}`}
                    emptyText="Belum ada data Jobs. Jalankan sinkron untuk memuatnya."
                    mobileCard={(r) => {
                        const pct = r.maxXp > 0 ? Math.max(0, Math.min(100, Math.round((r.xp / r.maxXp) * 100))) : null
                        return (
                            <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2.5 min-w-0">
                                    <span className="inline-flex items-center gap-2 min-w-0 flex-1">
                                        {r.iconId && <ItemIcon id={r.iconId} size={22} />}
                                        <span className="truncate text-xs font-semibold text-[var(--ui-text)]">{r.name}</span>
                                        {!isGuest && r.active && (
                                            <span className="w-1.5 h-1.5 rounded-full bg-[var(--ui-green)] shrink-0" aria-label="Aktif" />
                                        )}
                                    </span>
                                    <span className={`shrink-0 num text-xs font-semibold ${r.level != null ? 'text-[var(--ui-text)]' : 'text-[var(--ui-muted)]'}`}>
                                        {r.level != null ? `Lv.${r.level}` : `${r.payoutCount} bayaran`}
                                    </span>
                                </div>
                                <div className="flex items-center justify-between gap-3 text-[11px] num text-[var(--ui-muted)] pl-[30px]">
                                    {!isGuest && pct != null ? (
                                        <span className="flex items-center gap-2 flex-1 min-w-0">
                                            <span className="flex-1 max-w-[120px] h-1.5 rounded-full bg-[var(--ui-border)] overflow-hidden">
                                                <span style={{ width: `${pct}%` }} className="block h-full bg-[var(--ui-accent)]" />
                                            </span>
                                            <span className="truncate">{r.xp}/{r.maxXp}xp</span>
                                        </span>
                                    ) : (
                                        <span>{r.actionCount} aksi</span>
                                    )}
                                    <span className="shrink-0">{r.actionCount} aksi / {r.payoutCount} item</span>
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
                        title={selected.name}
                        subtitle={selected.active ? 'Job aktif' : 'Job tidak aktif'}
                        icon={selected.iconId ? <ItemIcon id={selected.iconId} size={22} /> : null}
                        width={inspectorPane?.width ?? UI_DEFAULTS.inspectorW}
                        onClose={() => setSelectedKey(null)}
                    >
                        {selected.level != null && (
                            <div className="p-3 rounded-xl bg-[var(--ui-bg)]/70 num space-y-1.5">
                                <div className="flex items-baseline justify-between">
                                    <span className="text-[11px] text-[var(--ui-muted)]">Progres</span>
                                    <span className="text-[11px] text-[var(--ui-muted)]">{selected.xp} / {selected.maxXp} xp</span>
                                </div>
                                <div className="text-sm font-semibold text-[var(--ui-text)]">Lv.{selected.level}</div>
                                {selected.maxXp > 0 && (
                                    <div className="w-full h-1.5 rounded-full bg-[var(--ui-border)] overflow-hidden">
                                        <div
                                            style={{ width: `${Math.max(0, Math.min(100, Math.round((selected.xp / selected.maxXp) * 100)))}%` }}
                                            className="h-full bg-[var(--ui-accent)]"
                                        />
                                    </div>
                                )}
                            </div>
                        )}

                        {bonusesMap[selected.name] && (() => {
                            const b = bonusesMap[selected.name]
                            const fin = b.final || { money: 0, points: 0, exp: 0 }
                            const hasBoost = Boolean(fin.money || fin.points || fin.exp)
                            return (
                                <div className="space-y-1.5 border-t border-[var(--ui-border)] pt-3">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--ui-muted)]">
                                            <span>Bonus</span>
                                            <HelperTip
                                                label="Penjelasan bonus Jobs"
                                                text="Persentase tambahan uang, poin, dan XP dari izin (Perm), item, event global, area, spawner, dan pet."
                                            />
                                        </span>
                                        <span className={`num text-[11px] ${hasBoost ? 'text-[var(--ui-green)]' : 'text-[var(--ui-muted)]'}`}>
                                            Akhir: {fin.money}% / {fin.points}% / {fin.exp}%
                                        </span>
                                    </div>
                                    <div className="grid grid-cols-4 gap-1 text-[11px] num text-[var(--ui-muted)] px-1.5">
                                        <span>Sumber</span>
                                        <span className="text-right">Uang</span>
                                        <span className="text-right">Poin</span>
                                        <span className="text-right">XP</span>
                                    </div>
                                    {[
                                        ['Perm', b.perm],
                                        ['Item', b.item],
                                        ['Global', b.global],
                                        ['Area', b.area],
                                        ['Spawner', b.spawner],
                                        ['PetPay', b.petPay],
                                        ['Akhir', b.final]
                                    ].filter(([, v]) => v).map(([label, v]) => {
                                        const activeRow = Boolean(v.money || v.points || v.exp)
                                        return (
                                            <div
                                                key={label}
                                                className={`grid grid-cols-4 gap-1 text-[11px] num px-1.5 py-1 rounded-md ${
                                                    activeRow ? 'bg-[var(--ui-green)]/12 text-[var(--ui-green)]' : 'text-[var(--ui-muted)]'
                                                }`}
                                            >
                                                <span>{label}</span>
                                                <span className="text-right">{v.money}%</span>
                                                <span className="text-right">{v.points}%</span>
                                                <span className="text-right">{v.exp}%</span>
                                            </div>
                                        )
                                    })}
                                </div>
                            )
                        })()}

                        {selected.lore.length > 0 && (
                            <div className="space-y-1 border-t border-[var(--ui-border)] pt-3">
                                <div className="text-[11px] font-medium text-[var(--ui-muted)]">Deskripsi</div>
                                {selected.lore.map((line, i) => (
                                    <div key={i} className="text-[11px] text-[var(--ui-muted)] leading-relaxed">{line}</div>
                                ))}
                            </div>
                        )}

                        <div className="space-y-2.5 border-t border-[var(--ui-border)] pt-3">
                            <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--ui-muted)]">
                                    <span>Bayaran per Aksi</span>
                                    <HelperTip
                                        label="Penjelasan bayaran per aksi"
                                        text="Uang dan XP yang didapat tiap melakukan aksi seperti break, place, kill, craft, atau smelt."
                                    />
                                </span>
                                {Object.values(selected.actions).some((a) => (a?.payouts?.length || 0) > PAYOUT_PREVIEW) && (
                                    <button
                                        type="button"
                                        onClick={() => setShowAllPayouts((v) => !v)}
                                        className="text-[11px] text-[var(--ui-accent)] hover:underline"
                                    >
                                        {showAllPayouts ? `Tampilkan ${PAYOUT_PREVIEW}` : 'Tampilkan semua'}
                                    </button>
                                )}
                            </div>
                            <div className="relative">
                                <Search size={13} strokeWidth={1.6} aria-hidden="true" className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--ui-muted)] pointer-events-none" />
                                <input
                                    type="text"
                                    value={payoutQuery}
                                    onChange={(e) => setPayoutQuery(e.target.value)}
                                    placeholder="Cari target aksi..."
                                    aria-label="Cari target aksi"
                                    className="w-full h-9 md:h-8 pl-8 pr-3 rounded-lg bg-[var(--ui-bg)] border border-[var(--ui-border)] text-xs text-[var(--ui-text)]"
                                />
                            </div>
                            {Object.entries(selected.actions).map(([action, aData]) => {
                                const q = payoutQuery.trim().toLowerCase()
                                const allPayouts = aData?.payouts || []
                                const payouts = q
                                    ? allPayouts.filter((p) => String(p.target || '').toLowerCase().includes(q))
                                    : allPayouts
                                if (q && payouts.length === 0) return null
                                const shown = showAllPayouts || q ? payouts : payouts.slice(0, PAYOUT_PREVIEW)
                                const truncated = !showAllPayouts && !q && payouts.length > PAYOUT_PREVIEW
                                return (
                                    <div key={action} className="rounded-xl bg-[var(--ui-bg)]/70 p-2.5 space-y-1.5">
                                        <div className="flex items-center justify-between">
                                            <span className="text-[11px] font-semibold text-[var(--ui-accent)] capitalize">{action}</span>
                                            <span className="num text-[11px] text-[var(--ui-muted)]">
                                                {truncated ? `${PAYOUT_PREVIEW} dari ${payouts.length}` : `${payouts.length} target`}
                                            </span>
                                        </div>
                                        <div className="max-h-48 overflow-y-auto space-y-1">
                                            {shown.map((p, i) => (
                                                <div key={i} className="flex items-center justify-between gap-2 num text-[11px]">
                                                    <span className="inline-flex items-center gap-1.5 min-w-0 text-[var(--ui-text)]">
                                                        <ItemIcon id={p.target} action={action} size={16} />
                                                        <span className="truncate">{p.target}</span>
                                                    </span>
                                                    <span className="text-[var(--ui-muted)] shrink-0">
                                                        ${p.money ?? 0} / {p.xp ?? 0}xp
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    </Inspector>
                </>
            )}
        </div>
    )
}
