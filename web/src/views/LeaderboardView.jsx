import { useEffect, useMemo, useState } from 'react'
import { DataTable } from '../components/DataTable.jsx'
import { Inspector } from '../components/Inspector.jsx'
import { SplitHandle } from '../components/SplitHandle.jsx'
import { SyncButton } from '../components/SyncButton.jsx'
import { SyncedBadge } from '../components/SyncedBadge.jsx'
import { Button, SegmentedTabs, Select } from '../components/ui/index.js'
import { UI_DEFAULTS, UI_LIMITS, loadViewState, saveViewState } from '../uiPrefs.js'
import { fmtMoney, fmtNum } from '../format.js'

const LB_DEFAULTS = { mode: 'baltop', job: '' }

export function LeaderboardView({ data, jobsData, inspectorPane, syncProps }) {
    const initial = useMemo(() => loadViewState('leaderboard', LB_DEFAULTS), [])
    const [mode, setMode] = useState(initial.mode === 'jobs' ? 'jobs' : 'baltop')
    const [selectedJob, setSelectedJob] = useState(typeof initial.job === 'string' ? initial.job : '')
    const [selectedKey, setSelectedKey] = useState(null)

    useEffect(() => {
        saveViewState('leaderboard', { mode, job: selectedJob })
    }, [mode, selectedJob])

    const baltop = data?.baltop || { captured_at: null, serverTotal: null, entries: [] }
    const jobsToplistStore = data?.jobsToplist || { captured_at: null, job: 'global', title: '', entries: [], byJob: {} }
    const byJob = useMemo(() => {
        const map = {}
        if (jobsToplistStore.byJob && typeof jobsToplistStore.byJob === 'object') {
            for (const [k, v] of Object.entries(jobsToplistStore.byJob)) {
                map[String(k).toLowerCase()] = v
            }
        }
        const topKey = String(jobsToplistStore.job || 'global').toLowerCase()
        if (!map[topKey] && Array.isArray(jobsToplistStore.entries) && jobsToplistStore.entries.length > 0) {
            map[topKey] = jobsToplistStore
        }
        return map
    }, [jobsToplistStore])

    const activeJobKey = selectedJob ? selectedJob.toLowerCase() : 'global'
    const currentJobList = byJob[activeJobKey] || { captured_at: null, job: activeJobKey, title: '', entries: [] }

    const jobNames = useMemo(() => {
        const keys = Object.keys(jobsData?.jobsInfo?.jobs || {})
        return keys.sort((a, b) => a.localeCompare(b))
    }, [jobsData])

    const jobPlayerName = (r) => r?.player || r?.name || '-'
    const jobPrimaryVal = (r) => (r?.level != null ? `Lv.${r.level}` : (r?.score != null ? fmtNum(r.score, 0) : '-'))
    const jobSecondaryVal = (r) => (r?.xp != null ? `${fmtNum(r.xp, 0)} XP` : (r?.raw || '-'))

    const rows = mode === 'baltop' ? (baltop.entries || []) : (currentJobList.entries || [])
    const hasBridgeJobsSchema = rows.some((r) => r?.level != null || r?.xp != null)
    const rowKey = (r, i) => (mode === 'baltop' ? `b-${r.rank}-${r.player}` : `j-${activeJobKey}-${r.rank ?? i}-${jobPlayerName(r)}`)
    const selected = useMemo(
        () => rows.find((r, i) => rowKey(r, i) === selectedKey) || null,
        [rows, selectedKey, mode, activeJobKey]
    )

    useEffect(() => {
        setSelectedKey(null)
    }, [mode, activeJobKey])

    useEffect(() => {
        inspectorPane?.onOpenChange?.(Boolean(selected))
    }, [selected, inspectorPane?.onOpenChange])

    const balColumns = [
        { key: 'rank', label: '#', align: 'right', render: (r) => <span className="num text-[var(--ui-muted)]">{r.rank}</span> },
        { key: 'player', label: 'Pemain', render: (r) => <span className="text-[var(--ui-text)] font-medium">{r.player}</span> },
        { key: 'balance', label: 'Saldo', align: 'right', render: (r) => <span className="num text-[var(--ui-green)]">{fmtMoney(r.balance)}</span> }
    ]

    const jobsColumns = [
        { key: 'rank', label: '#', align: 'right', render: (r) => <span className="num text-[var(--ui-muted)]">{r.rank}</span> },
        { key: 'player', label: 'Pemain', render: (r) => <span className="text-[var(--ui-text)] font-medium">{jobPlayerName(r)}</span> },
        { key: 'level', label: hasBridgeJobsSchema ? 'Level' : 'Skor', align: 'right', render: (r) => <span className="num text-[var(--ui-accent)]">{jobPrimaryVal(r)}</span> },
        { key: 'xp', label: hasBridgeJobsSchema ? 'XP' : 'Baris Asli', align: hasBridgeJobsSchema ? 'right' : 'left', className: 'hidden md:table-cell', render: (r) => <span className="num text-[var(--ui-muted)] text-[11px]">{jobSecondaryVal(r)}</span> }
    ]

    const customSyncProps = syncProps
        ? {
            ...syncProps,
            onSync: () => syncProps.onSync('leaderboard', mode === 'baltop' ? { all: true } : { job: selectedJob })
        }
        : null

    const canSyncLb = Boolean(syncProps && (syncProps.canSync ?? syncProps.isOnline))
    const allJobsDisabled = !canSyncLb || syncProps.syncRunning || syncProps.backendOffline

    return (
        <div className="flex flex-1 min-h-0 overflow-hidden">
            <div className="flex flex-col flex-1 min-w-0 min-h-0">
                <div
                    className="shrink-0 px-3 bg-[var(--ui-surface)] border-b border-[var(--ui-border)] flex items-center justify-between gap-2 text-xs"
                    style={{ height: 'var(--ui-subbar-h)', minHeight: 'var(--ui-subbar-h)' }}
                >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <SegmentedTabs
                            size="sm"
                            ariaLabel="Mode Leaderboard"
                            value={mode}
                            onChange={setMode}
                            className="shrink-0"
                            items={[
                                { id: 'baltop', label: 'Baltop' },
                                { id: 'jobs', label: 'Jobs Top' }
                            ]}
                        />

                        {mode === 'jobs' && (
                            <Select
                                selectSize="bar"
                                value={selectedJob}
                                onChange={(e) => setSelectedJob(e.target.value)}
                                aria-label="Pilih peringkat job"
                                className="min-w-0 flex-1 max-w-[140px] sm:max-w-[200px]"
                            >
                                <option value="">Global{byJob.global?.entries?.length ? ` (${byJob.global.entries.length})` : ''}</option>
                                {jobNames.map((j) => {
                                    const k = j.toLowerCase()
                                    const cnt = byJob[k]?.entries?.length || 0
                                    return (
                                        <option key={j} value={k}>
                                            {j}{cnt > 0 ? ` (${cnt})` : ' (-)'}
                                        </option>
                                    )
                                })}
                            </Select>
                        )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                        <span className="hidden lg:inline num text-[11px] text-[var(--ui-muted)]">{rows.length} pemain</span>
                        <span className="hidden md:inline-flex">
                            <SyncedBadge
                                iso={mode === 'baltop' ? baltop.captured_at : (currentJobList.captured_at || jobsToplistStore.captured_at)}
                                label={mode === 'baltop' ? 'Baltop diperbarui' : 'Toplist diperbarui'}
                            />
                        </span>
                        {mode === 'jobs' && syncProps && (
                            <Button
                                variant="ghost"
                                size="bar"
                                disabled={allJobsDisabled}
                                onClick={() => syncProps.onSync('leaderboard', { all: true })}
                                title="Sinkronkan semua peringkat job"
                                className="hidden sm:inline-flex hover:text-[var(--ui-accent)] shrink-0"
                            >
                                Semua
                            </Button>
                        )}
                        {customSyncProps && <SyncButton kind="leaderboard" iconOnly {...customSyncProps} />}
                    </div>
                </div>

                {mode === 'baltop' && baltop.serverTotal != null && (
                    <div className="shrink-0 px-3 py-2.5 bg-[var(--ui-bg)] border-b border-[var(--ui-border)] flex items-center justify-between text-xs">
                        <span className="text-[var(--ui-muted)] text-[11px] font-medium">Total Ekonomi Server</span>
                        <span className="num text-sm font-semibold text-[var(--ui-green)]">{fmtMoney(baltop.serverTotal)}</span>
                    </div>
                )}

                {mode === 'jobs' && currentJobList.title && (
                    <div className="shrink-0 px-3 py-2 bg-[var(--ui-bg)] border-b border-[var(--ui-border)] flex items-center justify-between text-xs">
                        <span className="text-[var(--ui-text)] font-medium">{currentJobList.title}</span>
                        <span className="num text-[var(--ui-muted)] text-[11px]">{activeJobKey}</span>
                    </div>
                )}

                <DataTable
                    columns={mode === 'baltop' ? balColumns : jobsColumns}
                    rows={rows}
                    rowKey={rowKey}
                    selectedKey={selectedKey}
                    onSelect={(_, k) => setSelectedKey(k)}
                    resetKey={`${mode}|${activeJobKey}`}
                    emptyText={mode === 'baltop'
                        ? 'Belum ada data Baltop. Jalankan sinkron untuk memuatnya.'
                        : `Belum ada data untuk "${activeJobKey}". Klik Sinkron atau Semua Job.`}
                    mobileCard={(r) => {
                        if (mode === 'baltop') {
                            return (
                                <div className="flex items-center justify-between gap-2.5 min-w-0">
                                    <span className="inline-flex items-center gap-2 min-w-0 flex-1">
                                        <span className="w-8 shrink-0 num text-[11px] font-medium text-[var(--ui-muted)]">#{r.rank}</span>
                                        <span className="truncate text-xs font-semibold text-[var(--ui-text)]">{r.player}</span>
                                    </span>
                                    <span className="shrink-0 num text-xs font-semibold text-[var(--ui-green)]">
                                        {fmtMoney(r.balance)}
                                    </span>
                                </div>
                            )
                        }
                        return (
                            <div className="flex items-center justify-between gap-2.5 min-w-0">
                                <span className="inline-flex items-center gap-2 min-w-0 flex-1">
                                    <span className="w-8 shrink-0 num text-[11px] font-medium text-[var(--ui-muted)]">#{r.rank}</span>
                                    <span className="truncate text-xs font-semibold text-[var(--ui-text)]">{jobPlayerName(r)}</span>
                                </span>
                                <span className="shrink-0 num text-xs font-semibold text-[var(--ui-accent)]">
                                    {jobPrimaryVal(r)}
                                </span>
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
                        title={mode === 'baltop' ? selected.player : jobPlayerName(selected)}
                        subtitle={`Peringkat #${selected.rank}`}
                        width={inspectorPane?.width ?? UI_DEFAULTS.inspectorW}
                        onClose={() => setSelectedKey(null)}
                    >
                        {mode === 'baltop' ? (
                            <div className="space-y-1.5 text-xs">
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Peringkat</span><span className="num text-[var(--ui-text)]">#{selected.rank}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Saldo</span><span className="num text-[var(--ui-green)]">{fmtMoney(selected.balance)}</span></div>
                                {baltop.serverTotal > 0 && (
                                    <div className="flex justify-between">
                                        <span className="text-[var(--ui-muted)]">Porsi</span>
                                        <span className="num text-[var(--ui-accent)]">{((selected.balance / baltop.serverTotal) * 100).toFixed(2)}%</span>
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className="space-y-1.5 text-xs">
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Peringkat</span><span className="num text-[var(--ui-text)]">#{selected.rank}</span></div>
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">{selected.level != null ? 'Level' : 'Skor'}</span><span className="num text-[var(--ui-accent)]">{jobPrimaryVal(selected)}</span></div>
                                {selected.xp != null ? (
                                    <div className="flex justify-between"><span className="text-[var(--ui-muted)]">XP</span><span className="num text-[var(--ui-text)]">{fmtNum(selected.xp, 2)}</span></div>
                                ) : selected.raw ? (
                                    <div className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70 num text-[11px] text-[var(--ui-muted)] break-words">
                                        {selected.raw}
                                    </div>
                                ) : null}
                            </div>
                        )}
                    </Inspector>
                </>
            )}
        </div>
    )
}
