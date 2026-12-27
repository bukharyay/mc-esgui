export const ENABLE_SGR_MOUSE = '\x1b[?1000h\x1b[?1006h'
export const DISABLE_SGR_MOUSE = '\x1b[?1000l\x1b[?1006l'

const SGR_GLOBAL_RE = /\x1b\[<(\d+);(\d+);(\d+)([mM])/g
const SGR_STRIP_RE = /\x1b\[<\d*(?:;\d*){0,2}[mM]?|\[<\d+(?:;\d*){1,2}[mM]?/g
const SGR_ONLY_RE = /^(?:\x1b\[<\d*(?:;\d*){0,2}[mM]?|\[<\d+(?:;\d*){1,2}[mM]?)+$/
const SGR_TRAILING_PARTIAL_RE = /\x1b(?:\[(?:<\d*(?:;\d*){0,2})?)?$/

export function isMouseSequence(str) {
    return typeof str === 'string' && str.length > 0 && SGR_ONLY_RE.test(str)
}

export function stripMouseSequences(str) {
    return String(str ?? '').replace(SGR_STRIP_RE, '')
}

export function parseSgrMouseEvents(chunk) {
    const text = String(chunk ?? '')
    const events = []
    SGR_GLOBAL_RE.lastIndex = 0
    let m
    while ((m = SGR_GLOBAL_RE.exec(text)) !== null) {
        const button = Number(m[1])
        const x = Number(m[2])
        const y = Number(m[3])
        const code = m[4]
        let type
        if (button === 64 || button === 68 || button === 80) type = 'wheel_up'
        else if (button === 65 || button === 69 || button === 81) type = 'wheel_down'
        else type = code === 'M' ? 'press' : 'release'
        events.push({ button, x, y, type })
    }
    return events
}

export function consumeSgrMouseBuffer(buffer, chunk) {
    const combined = `${buffer || ''}${String(chunk ?? '')}`
    const events = parseSgrMouseEvents(combined)
    let rest = ''
    const partial = combined.match(SGR_TRAILING_PARTIAL_RE)
    if (partial && partial[0].length <= 32) {
        rest = partial[0]
    }
    return { events, rest }
}

export function hitTestTabBar(x, y, tabBarRow, labels = [], { paddingX = 1, gap = 2 } = {}) {
    if (y !== tabBarRow) return -1
    let col = 1 + paddingX
    for (let i = 0; i < labels.length; i++) {
        const len = String(labels[i] ?? '').length
        const start = col
        const end = col + len - 1
        if (x >= start && x <= end) return i
        col = end + 1 + gap
    }
    return -1
}

export function hitTestTableRow(y, tableFirstRowY, rowCount) {
    if (rowCount <= 0) return -1
    const idx = y - tableFirstRowY
    return idx >= 0 && idx < rowCount ? idx : -1
}
