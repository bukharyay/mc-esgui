import { createElement as h, useState, useEffect, useRef } from 'react'
import { Box, Text } from 'ink'
import { useSafeInput } from '../useSafeInput.js'
import { isMouseSequence, stripMouseSequences } from '../mouse.js'

export function ChatTab({ chatLog = [], height = 16, width = 80, online, busy, onSend, setInputFocused, mouseEvents = null }) {
    const [typing, setTyping] = useState(false)
    const [draft, setDraft] = useState('')
    const [scrollOffset, setScrollOffset] = useState(0)
    const lastMouseSeqRef = useRef(mouseEvents?.seq ?? -1)

    const logHeight = Math.max(3, height - 3)
    const maxOffset = Math.max(0, chatLog.length - logHeight)
    const clampedOffset = Math.min(scrollOffset, maxOffset)
    const start = Math.max(0, chatLog.length - logHeight - clampedOffset)
    const visible = chatLog.slice(start, start + logHeight)

    useEffect(() => {
        if (!mouseEvents || mouseEvents.seq === lastMouseSeqRef.current) return
        lastMouseSeqRef.current = mouseEvents.seq
        let delta = 0
        for (const ev of mouseEvents.events || []) {
            if (ev.type === 'wheel_up') delta += 2
            else if (ev.type === 'wheel_down') delta -= 2
        }
        if (delta !== 0) {
            setScrollOffset((prev) => Math.max(0, Math.min(maxOffset, prev + delta)))
        }
    }, [mouseEvents, maxOffset])

    useSafeInput((input, key) => {
        if (isMouseSequence(input)) return
        if (typing) {
            if (key.escape) {
                setTyping(false)
                setInputFocused(false)
                return
            }
            if (key.return) {
                const msg = draft.trim()
                setTyping(false)
                setInputFocused(false)
                if (!msg) return
                const res = onSend(msg)
                if (!res || res.ok) {
                    setDraft('')
                }
                return
            }
            if (key.backspace || key.delete) {
                setDraft((prev) => prev.slice(0, -1))
                return
            }
            if (!key.ctrl && !key.meta && input) {
                const clean = stripMouseSequences(input)
                if (clean) setDraft((prev) => prev + clean)
            }
            return
        }

        if (input === 'i' || key.return) {
            setTyping(true)
            setInputFocused(true)
            return
        }
        if (key.upArrow) {
            setScrollOffset((prev) => Math.min(maxOffset, prev + 1))
        } else if (key.downArrow) {
            setScrollOffset((prev) => Math.max(0, prev - 1))
        }
    })

    const colorForKind = (kind) => {
        if (kind === 'self') return 'cyan'
        if (kind === 'system') return 'yellow'
        return 'white'
    }

    return h(
        Box,
        { flexDirection: 'column', height, width },
        h(
            Box,
            { flexDirection: 'column', flexGrow: 1, overflow: 'hidden' },
            visible.length === 0
                ? h(Text, { color: 'gray' }, online ? 'Connected. Waiting for chat messages...' : 'Offline. Press [c] to connect, or browse local tabs [3]-[5].')
                : visible.map((entry, idx) =>
                    h(Text, { key: `${start + idx}`, color: colorForKind(entry.kind), wrap: 'truncate-end' }, entry.text)
                )
        ),
        h(
            Box,
            { borderStyle: 'single', borderColor: typing ? 'cyan' : 'gray', paddingX: 1, marginTop: 0 },
            h(
                Text,
                { color: typing ? 'cyan' : 'gray', wrap: 'truncate-end' },
                typing
                    ? `> ${draft}_`
                    : busy
                        ? '> [Sync in progress - /commands locked]'
                        : online
                            ? '> Press [i] or [Enter] to chat or send /command'
                            : '> Offline - press [c] to connect'
            )
        )
    )
}
