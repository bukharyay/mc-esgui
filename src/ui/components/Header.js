import { createElement as h } from 'react'
import { Box, Text } from 'ink'
import { getIcons } from '../icons.js'

function formatMoney(val) {
    if (val == null || !Number.isFinite(val)) return '-'
    return `$${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function Header({ state, balance, onlinePlayers, cooldownLeft, width = 80, icons = getIcons(false), mouseEnabled = false }) {
    const statusMap = {
        online: { label: `${icons.online} ${state.username || 'user'}`, color: 'green' },
        connecting: { label: `${icons.connecting} CONNECTING`, color: 'yellow' },
        cooldown: { label: `${icons.cooldown} ${cooldownLeft ?? 0}s`, color: 'magenta' },
        error: { label: `${icons.error} ERROR`, color: 'red' },
        offline: { label: `${icons.offline}`, color: 'gray' }
    }
    const badge = statusMap[state.status] || statusMap.offline
    const rightText = `Saldo: ${formatMoney(balance)} | Online: ${onlinePlayers ?? '-'}`

    return h(
        Box,
        {
            borderStyle: 'single',
            borderColor: state.status === 'online' ? 'green' : state.status === 'cooldown' ? 'magenta' : 'cyan',
            paddingX: 1,
            width: Math.max(40, width),
            justifyContent: 'space-between'
        },
        h(
            Box,
            { gap: 2 },
            h(Text, { bold: true, color: 'cyan' }, 'mc-esgui TUI'),
            h(Text, { color: badge.color, bold: true }, badge.label),
            state.busy ? h(Text, { color: 'yellow', bold: true }, '[SYNC]') : null,
            mouseEnabled ? h(Text, { color: 'cyan' }, `[${icons.mouse}]`) : null
        ),
        h(Text, { color: 'white', wrap: 'truncate-end' }, rightText)
    )
}
