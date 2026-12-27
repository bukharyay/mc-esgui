import { createElement as h, useState, useMemo, useEffect, useRef } from 'react'
import { Box, Text } from 'ink'
import { useSafeInput } from '../useSafeInput.js'
import { loadJobsFromCatalog } from '../../services/jobs.js'
import { cycleSort, toggleSortDir, sortRows } from '../../utils/tableSort.js'
import { ScrollTable, computeWindowStart } from '../components/ScrollTable.js'
import { getIcons } from '../icons.js'
import { hitTestTableRow } from '../mouse.js'

const SORT_FIELDS = [
    { key: null, label: 'Default', defaultDir: 'asc' },
    { key: 'money', label: 'Money', defaultDir: 'desc' },
    { key: 'xp', label: 'XP', defaultDir: 'desc' },
    { key: 'points', label: 'Points', defaultDir: 'desc' },
    { key: 'target', label: 'Target', defaultDir: 'asc' }
]

function fmtNum(val) {
    if (val == null || !Number.isFinite(val)) return '-'
    return val.toFixed(2)
}

export function JobsTab({
    jobsCatalog,
    jobsInfo,
    jobsStats = null,
    height = 16,
    width = 80,
    icons = getIcons(false),
    mouseEvents = null,
    contentStartRow = 6
}) {
    const jobs = useMemo(() => {
        const fromCat = loadJobsFromCatalog(jobsCatalog)
        if (fromCat.length) return fromCat
        return Object.entries(jobsInfo?.jobs || {}).map(([name, info]) => ({
            name,
            active: Boolean(info.active),
            actions: Object.keys(info.actions || {})
        }))
    }, [jobsCatalog, jobsInfo])

    const [jobIdx, setJobIdx] = useState(0)
    const [actionIdx, setActionIdx] = useState(0)
    const [sort, setSort] = useState({ key: null, dir: 'asc' })
    const [rowIdx, setRowIdx] = useState(0)
    const lastMouseSeqRef = useRef(mouseEvents?.seq ?? -1)

    const safeJobIdx = jobs.length ? Math.min(jobIdx, jobs.length - 1) : 0
    const selectedJob = jobs[safeJobIdx] || null
    const actions = selectedJob
        ? Object.keys(jobsInfo?.jobs?.[selectedJob.name]?.actions || {})
        : []
    const safeActionIdx = actions.length ? Math.min(actionIdx, actions.length - 1) : 0
    const selectedAction = actions[safeActionIdx] || null
    const payouts = useMemo(() => {
        const raw = selectedJob && selectedAction
            ? jobsInfo?.jobs?.[selectedJob.name]?.actions?.[selectedAction]?.payouts || []
            : []
        return sortRows(raw, sort)
    }, [selectedJob, selectedAction, jobsInfo, sort])

    const tableHeight = Math.max(4, height - 4)
    const bodyHeight = Math.max(1, tableHeight - 2)
    const pageJump = Math.max(1, tableHeight - 3)
    const safeRowIdx = payouts.length ? Math.min(rowIdx, payouts.length - 1) : 0
    const viewStart = computeWindowStart(payouts.length, safeRowIdx, bodyHeight)

    useEffect(() => {
        if (!mouseEvents || mouseEvents.seq === lastMouseSeqRef.current) return
        lastMouseSeqRef.current = mouseEvents.seq
        for (const ev of mouseEvents.events || []) {
            if (ev.type === 'wheel_up') {
                setRowIdx((prev) => Math.max(0, prev - 3))
            } else if (ev.type === 'wheel_down') {
                setRowIdx((prev) => Math.min(Math.max(0, payouts.length - 1), prev + 3))
            } else if (ev.type === 'press' && ev.button === 0) {
                const visibleCount = Math.min(bodyHeight, Math.max(0, payouts.length - viewStart))
                const rel = hitTestTableRow(ev.y, contentStartRow + 3, visibleCount)
                if (rel >= 0) setRowIdx(viewStart + rel)
            }
        }
    }, [mouseEvents, payouts.length, bodyHeight, viewStart, contentStartRow])

    useSafeInput((input, key) => {
        if (key.leftArrow) {
            setJobIdx((prev) => (jobs.length ? (prev - 1 + jobs.length) % jobs.length : 0))
            setActionIdx(0)
            setRowIdx(0)
            return
        }
        if (key.rightArrow) {
            setJobIdx((prev) => (jobs.length ? (prev + 1) % jobs.length : 0))
            setActionIdx(0)
            setRowIdx(0)
            return
        }
        if (input === 'a') {
            setActionIdx((prev) => (actions.length ? (prev + 1) % actions.length : 0))
            setRowIdx(0)
            return
        }
        if (input === 'o') {
            setSort((prev) => cycleSort(prev, SORT_FIELDS))
            setRowIdx(0)
            return
        }
        if (input === 'O') {
            setSort((prev) => toggleSortDir(prev))
            setRowIdx(0)
            return
        }
        if (key.upArrow || input === 'k') {
            setRowIdx((prev) => Math.max(0, prev - 1))
        } else if (key.downArrow || input === 'j') {
            setRowIdx((prev) => Math.min(Math.max(0, payouts.length - 1), prev + 1))
        } else if (key.pageUp) {
            setRowIdx((prev) => Math.max(0, prev - pageJump))
        } else if (key.pageDown) {
            setRowIdx((prev) => Math.min(Math.max(0, payouts.length - 1), prev + pageJump))
        }
    })

    const targetWidth = Math.max(18, Math.min(34, width - 38))
    const columns = [
        { key: 'target', label: 'Target', width: targetWidth },
        { key: 'money', label: 'Money', width: 10, align: 'right', format: fmtNum },
        { key: 'points', label: 'Points', width: 10, align: 'right', format: fmtNum },
        { key: 'xp', label: 'XP', width: 10, align: 'right', format: fmtNum }
    ]

    const sortMeta = SORT_FIELDS.find((f) => f.key === sort.key) || SORT_FIELDS[0]
    const sortDirLabel = sort.key ? ` ${sort.dir === 'asc' ? icons.sortAsc : icons.sortDesc}` : ''

    const jobStat = selectedJob ? jobsStats?.stats?.[selectedJob.name] : null
    const statSuffix = jobStat ? ` | Lv.${jobStat.level} (${jobStat.xp}/${jobStat.maxXp}xp)` : ''
    const jobLine = jobs.length
        ? `Job: ${selectedJob.active ? `${icons.active} ` : ''}${selectedJob.name}${statSuffix} (${safeJobIdx + 1}/${jobs.length}) [Left/Right]`
        : 'No jobs loaded. Sync jobs while online.'

    const actionLine = actions.length
        ? `Action: ${actions.map((a, i) => (i === safeActionIdx ? `[${a}]` : a)).join(' ')} | Sort:${sortMeta.label}${sortDirLabel}`
        : 'No payout actions loaded for this job.'

    const selected = payouts[safeRowIdx] || null
    const detailLine = selected
        ? `${selectedJob?.name || '-'} | ${selectedAction || '-'} | ${selected.raw || `${selected.target} -> ${fmtNum(selected.money)}$ ${fmtNum(selected.points)}pts ${fmtNum(selected.xp)}xp`}`
        : 'No payout selected.'

    return h(
        Box,
        { flexDirection: 'column', height, width },
        h(Text, { bold: true, color: selectedJob?.active ? 'green' : 'cyan', wrap: 'truncate-end' }, jobLine),
        h(Text, { color: 'yellow', wrap: 'truncate-end' }, actionLine),
        h(ScrollTable, {
            columns,
            rows: payouts,
            selectedIndex: safeRowIdx,
            height: tableHeight,
            emptyText: 'No payout data available.'
        }),
        h(Text, { color: 'gray', wrap: 'truncate-end' }, detailLine)
    )
}
