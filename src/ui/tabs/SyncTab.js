import { createElement as h, useEffect, useRef } from 'react'
import { Box, Text } from 'ink'
import { useSafeInput } from '../useSafeInput.js'

const SYNC_BUTTONS = [
    { key: 'shop', label: '[s] Sync Shop' },
    { key: 'jobs', label: '[j] Sync Jobs + Rank' },
    { key: 'quests', label: '[u] Sync Quests' }
]

export function SyncTab({ syncLog = [], online, busy, height = 16, width = 80, onSync, mouseEvents = null, contentStartRow = 6 }) {
    const lastMouseSeqRef = useRef(mouseEvents?.seq ?? -1)

    useEffect(() => {
        if (!mouseEvents || mouseEvents.seq === lastMouseSeqRef.current) return
        lastMouseSeqRef.current = mouseEvents.seq
        if (!online || busy) return
        for (const ev of mouseEvents.events || []) {
            if (ev.type === 'press' && ev.button === 0 && ev.y === contentStartRow) {
                let col = 3 // border (1) + paddingX (1) + 1-indexed (1)
                for (const btn of SYNC_BUTTONS) {
                    const start = col
                    const end = col + btn.label.length - 1
                    if (ev.x >= start && ev.x <= end) {
                        onSync(btn.key)
                        return
                    }
                    col = end + 1 + 2 // gap 2
                }
            }
        }
    }, [mouseEvents, online, busy, contentStartRow, onSync])

    useSafeInput((input) => {
        if (!online || busy) return
        if (input === 's') onSync('shop')
        else if (input === 'j') onSync('jobs')
        else if (input === 'u') onSync('quests')
    })

    const logHeight = Math.max(3, height - 5)
    const visibleLogs = syncLog.slice(-logHeight)

    return h(
        Box,
        { flexDirection: 'column', height, width },
        h(
            Box,
            { gap: 2, marginBottom: 1 },
            ...SYNC_BUTTONS.map((btn) =>
                h(Text, { key: btn.key, bold: true, color: online && !busy ? 'cyan' : 'gray' }, btn.label)
            ),
            busy ? h(Text, { color: 'yellow', bold: true }, 'Running...') : null
        ),
        h(
            Text,
            { color: online ? 'green' : 'yellow', wrap: 'truncate-end' },
            online
                ? 'Live session ready. Sync saves atomically to data/ without disconnecting.'
                : 'Offline - press [c] to connect to ViaProxy before running live sync.'
        ),
        h(
            Box,
            { flexDirection: 'column', borderStyle: 'single', borderColor: 'gray', paddingX: 1, marginTop: 1, flexGrow: 1 },
            visibleLogs.length === 0
                ? h(Text, { color: 'gray' }, 'No sync activity yet.')
                : visibleLogs.map((line, i) =>
                    h(Text, { key: `${syncLog.length - visibleLogs.length + i}`, wrap: 'truncate-end' }, line)
                )
        )
    )
}
