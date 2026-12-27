import { createElement as h, useState, useMemo, useEffect, useRef } from 'react'
import { Box, Text } from 'ink'
import { useSafeInput } from '../useSafeInput.js'
import { rankActivities, findArbitrage } from '../../services/economy.js'
import { cycleSort, toggleSortDir, sortRows } from '../../utils/tableSort.js'
import { ScrollTable, computeWindowStart } from '../components/ScrollTable.js'
import { getIcons } from '../icons.js'
import { hitTestTableRow } from '../mouse.js'

const RANK_SORT_FIELDS = [
    { key: 'combined_value', label: 'Total', defaultDir: 'desc' },
    { key: 'job_money', label: 'Job$', defaultDir: 'desc' },
    { key: 'job_xp', label: 'XP', defaultDir: 'desc' },
    { key: 'shop_sell_unit', label: 'Sell/u', defaultDir: 'desc' },
    { key: 'job', label: 'Job', defaultDir: 'asc' }
]

const ARB_SORT_FIELDS = [
    { key: 'profit', label: 'Profit', defaultDir: 'desc' },
    { key: 'roi_pct', label: 'ROI%', defaultDir: 'desc' },
    { key: 'job_bonus', label: 'Job$', defaultDir: 'desc' },
    { key: 'cost', label: 'Cost', defaultDir: 'asc' },
    { key: 'recipe', label: 'Recipe', defaultDir: 'asc' }
]

function fmtNum(val) {
    if (val == null || !Number.isFinite(val)) return '-'
    return val.toFixed(2)
}

export function RankTab({
    shopNormalized = [],
    jobsInfo = { jobs: {} },
    recipes = [],
    height = 16,
    width = 80,
    icons = getIcons(false),
    mouseEvents = null,
    contentStartRow = 6
}) {
    const [mode, setMode] = useState('ranking') // 'ranking' | 'arbitrage'
    const [activeOnly, setActiveOnly] = useState(false)
    const [includeJobs, setIncludeJobs] = useState(true)
    const [rankSort, setRankSort] = useState({ key: 'combined_value', dir: 'desc' })
    const [arbSort, setArbSort] = useState({ key: 'profit', dir: 'desc' })
    const [selectedIndex, setSelectedIndex] = useState(0)
    const lastMouseSeqRef = useRef(mouseEvents?.seq ?? -1)

    const ranked = useMemo(() => {
        const all = rankActivities(shopNormalized, jobsInfo)
        const filtered = activeOnly ? all.filter((r) => r.active) : all
        return sortRows(filtered, rankSort)
    }, [shopNormalized, jobsInfo, activeOnly, rankSort])

    const arbitrage = useMemo(() => {
        const list = findArbitrage(shopNormalized, recipes, {
            jobsInfo,
            includeJobs,
            activeJobsOnly: activeOnly
        })
        return sortRows(list, arbSort)
    }, [shopNormalized, recipes, jobsInfo, includeJobs, activeOnly, arbSort])

    const rows = mode === 'ranking' ? ranked : arbitrage
    const activeSort = mode === 'ranking' ? rankSort : arbSort
    const activeFields = mode === 'ranking' ? RANK_SORT_FIELDS : ARB_SORT_FIELDS
    const tableHeight = Math.max(4, height - 3)
    const bodyHeight = Math.max(1, tableHeight - 2)
    const pageJump = Math.max(1, tableHeight - 3)
    const safeIdx = rows.length ? Math.min(selectedIndex, rows.length - 1) : 0
    const viewStart = computeWindowStart(rows.length, safeIdx, bodyHeight)

    useEffect(() => {
        if (!mouseEvents || mouseEvents.seq === lastMouseSeqRef.current) return
        lastMouseSeqRef.current = mouseEvents.seq
        for (const ev of mouseEvents.events || []) {
            if (ev.type === 'wheel_up') {
                setSelectedIndex((prev) => Math.max(0, prev - 3))
            } else if (ev.type === 'wheel_down') {
                setSelectedIndex((prev) => Math.min(Math.max(0, rows.length - 1), prev + 3))
            } else if (ev.type === 'press' && ev.button === 0) {
                const visibleCount = Math.min(bodyHeight, Math.max(0, rows.length - viewStart))
                const rel = hitTestTableRow(ev.y, contentStartRow + 2, visibleCount)
                if (rel >= 0) setSelectedIndex(viewStart + rel)
            }
        }
    }, [mouseEvents, rows.length, bodyHeight, viewStart, contentStartRow])

    useSafeInput((input, key) => {
        if (input === 'r') {
            setMode('ranking')
            setSelectedIndex(0)
            return
        }
        if (input === 'b') {
            setMode('arbitrage')
            setSelectedIndex(0)
            return
        }
        if (input === 'p' && mode === 'arbitrage') {
            setIncludeJobs((prev) => !prev)
            setSelectedIndex(0)
            return
        }
        if (input === 'a' && (mode === 'ranking' || includeJobs)) {
            setActiveOnly((prev) => !prev)
            setSelectedIndex(0)
            return
        }
        if (input === 'o') {
            if (mode === 'ranking') setRankSort((prev) => cycleSort(prev, RANK_SORT_FIELDS))
            else setArbSort((prev) => cycleSort(prev, ARB_SORT_FIELDS))
            setSelectedIndex(0)
            return
        }
        if (input === 'O') {
            if (mode === 'ranking') setRankSort((prev) => toggleSortDir(prev))
            else setArbSort((prev) => toggleSortDir(prev))
            setSelectedIndex(0)
            return
        }
        if (key.upArrow || input === 'k') {
            setSelectedIndex((prev) => Math.max(0, prev - 1))
        } else if (key.downArrow || input === 'j') {
            setSelectedIndex((prev) => Math.min(Math.max(0, rows.length - 1), prev + 1))
        } else if (key.pageUp) {
            setSelectedIndex((prev) => Math.max(0, prev - pageJump))
        } else if (key.pageDown) {
            setSelectedIndex((prev) => Math.min(Math.max(0, rows.length - 1), prev + pageJump))
        }
    })

    const rankTargetWidth = Math.max(12, Math.min(24, width - 58))
    const rankColumns = [
        { key: 'job', label: 'Job', width: 11, format: (v, r) => (r.active ? `${icons.active}${v}` : v) },
        { key: 'action', label: 'Act', width: 7 },
        { key: 'target', label: 'Target', width: rankTargetWidth },
        { key: 'job_money', label: 'Job$', width: 7, align: 'right', format: fmtNum },
        { key: 'job_xp', label: 'XP', width: 7, align: 'right', format: fmtNum },
        { key: 'shop_sell_unit', label: 'Sell/u', width: 8, align: 'right', format: fmtNum },
        { key: 'combined_value', label: 'Total', width: 9, align: 'right', format: fmtNum }
    ]

    const arbRecipeWidth = Math.max(16, Math.min(30, width - 48))
    const arbColumns = [
        { key: 'recipe', label: 'Recipe', width: arbRecipeWidth },
        { key: 'cost', label: 'Cost', width: 8, align: 'right', format: fmtNum },
        { key: 'shop_revenue', label: 'Shop', width: 8, align: 'right', format: fmtNum },
        { key: 'job_bonus', label: 'Job$', width: 7, align: 'right', format: fmtNum },
        { key: 'profit', label: 'Profit', width: 9, align: 'right', format: fmtNum },
        { key: 'roi_pct', label: 'ROI%', width: 7, align: 'right', format: (v) => (v == null ? '-' : `${v.toFixed(1)}%`) }
    ]

    const sortMeta = activeFields.find((f) => f.key === activeSort.key) || activeFields[0]
    const sortDirLabel = activeSort.dir === 'asc' ? icons.sortAsc : icons.sortDesc
    const selected = rows[safeIdx] || null

    const headerTitle = mode === 'ranking'
        ? `Rank(${activeOnly ? 'ACT' : 'ALL'}) Sort:${sortMeta.label} ${sortDirLabel}`
        : `Arb(${recipes.length}) Job:${includeJobs ? (activeOnly ? 'ACT' : 'ALL') : 'OFF'} Sort:${sortMeta.label} ${sortDirLabel}`

    const headerHint = mode === 'ranking'
        ? '[r]Rk [b]Arb [a]Act [o/O]Sort'
        : `[r]Rk [b]Arb [p]Job${includeJobs ? ' [a]Act' : ''} [o/O]Sort`

    const detailLine = !selected
        ? 'No item selected.'
        : mode === 'ranking'
            ? `Tot:${fmtNum(selected.combined_value)} | ${selected.id} | J:${fmtNum(selected.job_money)} XP:${fmtNum(selected.job_xp)} S:${fmtNum(selected.shop_sell_unit)}`
            : `P:${fmtNum(selected.profit)}(${selected.roi_pct?.toFixed(1) ?? '-'}%) | C:${fmtNum(selected.cost)} S:${fmtNum(selected.shop_revenue)} J:${fmtNum(selected.job_bonus)}(+${fmtNum(selected.job_xp)}xp) ${selected.job_sources?.join(',') || '-'} | ${selected.recipe}`

    return h(
        Box,
        { flexDirection: 'column', height, width },
        h(
            Box,
            { justifyContent: 'space-between' },
            h(Text, { bold: true, color: 'cyan', wrap: 'truncate-end' }, headerTitle),
            h(Text, { color: 'gray', wrap: 'truncate-end' }, headerHint)
        ),
        h(ScrollTable, {
            columns: mode === 'ranking' ? rankColumns : arbColumns,
            rows,
            selectedIndex: safeIdx,
            height: tableHeight,
            emptyText: mode === 'ranking' ? 'No activity data loaded.' : 'No valid recipes matched shop prices.'
        }),
        h(
            Text,
            {
                color: mode === 'arbitrage' && selected
                    ? (selected.profit > 0 ? 'green' : selected.profit < 0 ? 'red' : 'gray')
                    : 'gray',
                wrap: 'truncate-end'
            },
            detailLine
        )
    )
}
