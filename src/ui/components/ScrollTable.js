import { createElement as h } from 'react'
import { Box, Text } from 'ink'

export function truncate(str, width) {
    const s = String(str ?? '')
    if (width <= 0) return ''
    if (s.length <= width) return s
    if (width <= 3) return s.slice(0, width)
    return `${s.slice(0, width - 3)}...`
}

export function padCell(str, width, align = 'left') {
    const t = truncate(str, width)
    return align === 'right' ? t.padStart(width, ' ') : t.padEnd(width, ' ')
}

export function computeWindowStart(rowCount, selectedIndex, bodyHeight) {
    const safeIndex = rowCount ? Math.max(0, Math.min(selectedIndex, rowCount - 1)) : 0
    if (safeIndex < bodyHeight) return 0
    return Math.min(safeIndex - bodyHeight + 1, Math.max(0, rowCount - bodyHeight))
}

export function ScrollTable({
    columns = [],
    rows = [],
    selectedIndex = 0,
    height = 12,
    emptyText = 'No data available.'
}) {
    const bodyHeight = Math.max(1, height - 2)
    const safeIndex = rows.length ? Math.max(0, Math.min(selectedIndex, rows.length - 1)) : 0
    const start = computeWindowStart(rows.length, safeIndex, bodyHeight)
    const visibleRows = rows.slice(start, start + bodyHeight)

    const headerLine = columns
        .map((c) => padCell(c.label, c.width, c.align))
        .join(' ')

    return h(
        Box,
        { flexDirection: 'column' },
        h(Text, { bold: true, color: 'cyan', wrap: 'truncate-end' }, headerLine),
        rows.length === 0
            ? h(Text, { color: 'gray' }, emptyText)
            : h(
                Box,
                { flexDirection: 'column' },
                ...visibleRows.map((row, i) => {
                    const realIdx = start + i
                    const isSelected = realIdx === safeIndex
                    const line = columns
                        .map((c) => {
                            const raw = c.format ? c.format(row[c.key], row) : row[c.key]
                            return padCell(raw ?? '-', c.width, c.align)
                        })
                        .join(' ')
                    return h(
                        Text,
                        {
                            key: `${realIdx}`,
                            wrap: 'truncate-end',
                            color: isSelected ? 'black' : 'white',
                            backgroundColor: isSelected ? 'yellow' : undefined
                        },
                        line
                    )
                })
            ),
        h(
            Text,
            { color: 'gray', dimColor: true },
            rows.length
                ? `Showing ${start + 1}-${Math.min(start + bodyHeight, rows.length)} of ${rows.length}`
                : ''
        )
    )
}
