import { createElement as h, useState, useEffect, useRef } from 'react'
import { Box, Text } from 'ink'
import { useSafeInput } from '../useSafeInput.js'
import { ScrollTable, computeWindowStart } from '../components/ScrollTable.js'
import { getIcons } from '../icons.js'
import { hitTestTableRow } from '../mouse.js'

export function QuestsTab({
    quests = [],
    height = 16,
    width = 80,
    online,
    busy,
    onRefresh,
    icons = getIcons(false),
    mouseEvents = null,
    contentStartRow = 6
}) {
    const [selectedIndex, setSelectedIndex] = useState(0)
    const lastMouseSeqRef = useRef(mouseEvents?.seq ?? -1)
    const tableHeight = Math.max(4, height - 3)
    const bodyHeight = Math.max(1, tableHeight - 2)
    const pageJump = Math.max(1, tableHeight - 3)
    const safeIdx = quests.length ? Math.min(selectedIndex, quests.length - 1) : 0
    const viewStart = computeWindowStart(quests.length, safeIdx, bodyHeight)

    useEffect(() => {
        if (!mouseEvents || mouseEvents.seq === lastMouseSeqRef.current) return
        lastMouseSeqRef.current = mouseEvents.seq
        for (const ev of mouseEvents.events || []) {
            if (ev.type === 'wheel_up') {
                setSelectedIndex((prev) => Math.max(0, prev - 2))
            } else if (ev.type === 'wheel_down') {
                setSelectedIndex((prev) => Math.min(Math.max(0, quests.length - 1), prev + 2))
            } else if (ev.type === 'press' && ev.button === 0) {
                const visibleCount = Math.min(bodyHeight, Math.max(0, quests.length - viewStart))
                const rel = hitTestTableRow(ev.y, contentStartRow + 1, visibleCount)
                if (rel >= 0) setSelectedIndex(viewStart + rel)
            }
        }
    }, [mouseEvents, quests.length, bodyHeight, viewStart, contentStartRow])

    useSafeInput((input, key) => {
        if (input === 'r') {
            if (online && !busy) onRefresh()
            return
        }
        if (key.upArrow || input === 'k') {
            setSelectedIndex((prev) => Math.max(0, prev - 1))
        } else if (key.downArrow || input === 'j') {
            setSelectedIndex((prev) => Math.min(Math.max(0, quests.length - 1), prev + 1))
        } else if (key.pageUp) {
            setSelectedIndex((prev) => Math.max(0, prev - pageJump))
        } else if (key.pageDown) {
            setSelectedIndex((prev) => Math.min(Math.max(0, quests.length - 1), prev + pageJump))
        }
    })

    const selected = quests[safeIdx] || null

    const columns = [
        { key: 'job', label: 'Job', width: 12 },
        { key: 'title', label: 'Quest', width: Math.max(18, Math.min(28, width - 58)) },
        { key: 'tier', label: 'Tier', width: 8 },
        { key: 'reward', label: 'Reward', width: 9, align: 'right' },
        { key: 'progress', label: 'Progress', width: 10, align: 'right', format: (v, row) => (row.completed ? icons.done : v || '-') },
        { key: 'skipsLeft', label: 'Skips', width: 5, align: 'right' }
    ]

    const fmtNum = (n) => (typeof n === 'number' && Number.isFinite(n) ? (Number.isInteger(n) ? String(n) : n.toFixed(1)) : '-')
    const evPart = selected && typeof selected.estimated_value === 'number'
        ? `EV $${fmtNum(selected.estimated_value)} | XP ${fmtNum(selected.remaining_job_xp)} | `
        : ''
    const detailLine = selected
        ? `${evPart}${selected.resetIn ? `Reset: ${selected.resetIn} | ` : ''}${selected.objectives?.join(' | ') || '-'}`
        : online ? 'Press [r] to fetch /jobs quests live.' : 'No cached quests. Connect online and press [r].'

    return h(
        Box,
        { flexDirection: 'column', height, width },
        h(ScrollTable, {
            columns,
            rows: quests,
            selectedIndex: safeIdx,
            height: tableHeight,
            emptyText: 'No quests loaded yet.'
        }),
        h(
            Box,
            { marginTop: 1 },
            h(Text, { color: selected?.completed ? 'green' : 'cyan', wrap: 'truncate-end' }, detailLine)
        )
    )
}
