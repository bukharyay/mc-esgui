import { createElement as h } from 'react'
import { Box, Text } from 'ink'

export function Footer({ hints = '', toast = '' }) {
    return h(
        Box,
        {
            borderStyle: 'single',
            borderColor: toast ? 'yellow' : 'gray',
            paddingX: 1,
            justifyContent: 'space-between'
        },
        h(Text, { color: 'gray', wrap: 'truncate-end' }, hints),
        toast ? h(Text, { color: 'yellow', wrap: 'truncate-end' }, ` ${toast}`) : null
    )
}
