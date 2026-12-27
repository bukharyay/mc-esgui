import { createElement as h } from 'react'
import { Box, Text } from 'ink'
import { getIcons, formatTabLabel } from '../icons.js'

export function TabBar({ tabs, activeTab, icons = getIcons(false) }) {
    return h(
        Box,
        { paddingX: 1, gap: 2, marginBottom: 0 },
        ...tabs.map((label, idx) => {
            const active = idx === activeTab
            const tabKey = String(label).toLowerCase()
            const text = formatTabLabel(idx, label, icons?.tabs?.[tabKey] || '')
            return h(
                Text,
                {
                    key: label,
                    bold: active,
                    color: active ? 'black' : 'gray',
                    backgroundColor: active ? 'cyan' : undefined
                },
                text
            )
        })
    )
}
