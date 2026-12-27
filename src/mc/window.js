import { extractDisplayName, extractLoreLines } from './text.js'

export const DECOR_IDS = new Set([
    'gray_stained_glass_pane',
    'black_stained_glass_pane',
    'white_stained_glass_pane',
    'light_gray_stained_glass_pane'
])

export function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms))
}

export function windowFingerprint(win) {
    if (!win || !Array.isArray(win.slots)) return ''
    const parts = []
    const limit = Math.min(Math.max(0, Number(win.inventoryStart) || 0), win.slots.length)
    for (let i = 0; i < limit; i++) {
        const it = win.slots[i]
        if (!it || DECOR_IDS.has(it.name)) continue
        const name = extractDisplayName(it)
        const lore = extractLoreLines(it).join('\n')
        parts.push(`${i}:${it.name}:${it.count}:${name}:${lore}`)
    }
    return parts.join('|')
}

const ACTION_LORE_RE = /\b(buy\s*price|sell\s*price|harga\s*beli|harga\s*jual|cannot\s+be\s+(bought|sold)|confirm(?:\s+purchase)?|konfirmasi|(?:left|right|shift\s*\+\s*(?:left|right))?[-\s]*click\s+to\s+(buy|sell|start|skip|accept|purchase|claim|confirm|cancel|add|remove)|klik\s+untuk\s+(?:membeli|menjual|memulai|konfirmasi|batal|skip))\b/i

export function isActionLore(loreLines = []) {
    if (!Array.isArray(loreLines) || loreLines.length === 0) return false
    return loreLines.some((line) => ACTION_LORE_RE.test(String(line || '')))
}

export async function waitForStableWindow(bot, candidateWin, {
    settleMs = 150,
    maxSettleMs = 800,
    pollMs = 50
} = {}) {
    const initial = candidateWin || bot?.currentWindow
    if (!initial || settleMs <= 0) return initial

    const start = Date.now()
    let sawCurrentWindow = Boolean(bot?.currentWindow)
    let lastWin = initial
    let lastFp = windowFingerprint(initial)
    let stableSince = lastFp ? start : null

    while (Date.now() - start < maxSettleMs) {
        await sleep(pollMs)
        if (bot?.currentWindow) sawCurrentWindow = true
        if (sawCurrentWindow && bot?.currentWindow === null) {
            return null
        }
        const cur = bot?.currentWindow || lastWin
        const curFp = windowFingerprint(cur)
        if (cur !== lastWin || curFp !== lastFp) {
            lastWin = cur
            lastFp = curFp
            stableSince = curFp ? Date.now() : null
            continue
        }
        if (stableSince !== null && Date.now() - stableSince >= settleMs) {
            return cur
        }
    }
    if (sawCurrentWindow && bot?.currentWindow === null) return null
    return bot?.currentWindow || lastWin
}

export function safeClickWindow(bot, expectedWin, slot, {
    expectedId = null,
    allowActionLore = false,
    forbidGlassPane = true
} = {}) {
    if (!bot || typeof bot.clickWindow !== 'function') {
        throw new Error('Cannot click window: bot unavailable')
    }
    if (!expectedWin || !Array.isArray(expectedWin.slots)) {
        throw new Error('Cannot click window: invalid window')
    }
    if (bot.currentWindow !== expectedWin) {
        throw new Error('Unsafe click blocked: window changed before click')
    }
    const limit = Math.min(Math.max(0, Number(expectedWin.inventoryStart) || 0), expectedWin.slots.length)
    if (!Number.isInteger(slot) || slot < 0 || slot >= limit) {
        throw new Error(`Unsafe click blocked: slot ${slot} out of bounds (0..${limit - 1})`)
    }
    const item = expectedWin.slots[slot]
    if (!item || !item.name) {
        throw new Error(`Unsafe click blocked: slot ${slot} is empty`)
    }
    if (expectedId && item.name !== expectedId) {
        throw new Error(`Unsafe click blocked: slot ${slot} mismatch (${item.name} !== ${expectedId})`)
    }
    if (forbidGlassPane && String(item.name).endsWith('_stained_glass_pane')) {
        throw new Error(`Unsafe click blocked: glass pane ${item.name} at slot ${slot}`)
    }
    if (!allowActionLore && isActionLore(extractLoreLines(item))) {
        throw new Error(`Unsafe click blocked: action lore on ${item.name} at slot ${slot}`)
    }
    bot.clickWindow(slot, 0, 0)
}

export function waitForWindow(bot, timeoutMs = 6000, trigger = null, { settleMs = 0, maxSettleMs = 800 } = {}) {
    return new Promise((resolve, reject) => {
        let settled = false

        const cleanup = () => {
            clearTimeout(timer)
            bot.removeListener('windowOpen', onOpen)
        }

        const onOpen = (win) => {
            if (settled) return
            settled = true
            cleanup()
            if (settleMs > 0) {
                waitForStableWindow(bot, win, { settleMs, maxSettleMs }).then(resolve, reject)
            } else {
                resolve(win)
            }
        }

        const timer = setTimeout(() => {
            if (settled) return
            settled = true
            cleanup()
            reject(new Error('Timeout windowOpen'))
        }, timeoutMs)

        bot.once('windowOpen', onOpen)

        if (typeof trigger === 'function') {
            try {
                trigger()
            } catch (err) {
                if (!settled) {
                    settled = true
                    cleanup()
                    reject(err)
                }
            }
        }
    })
}

export function waitForWindowOrUpdate(bot, win, timeoutMs = 4500, trigger = null, { settleMs = 0, maxSettleMs = 800 } = {}) {
    return new Promise((resolve, reject) => {
        const beforeFp = windowFingerprint(win)
        let settled = false
        let pollTimer = null

        const cleanup = () => {
            clearTimeout(timer)
            if (pollTimer) clearInterval(pollTimer)
            bot.removeListener('windowOpen', onOpen)
        }

        const finish = (result) => {
            if (settled) return
            settled = true
            cleanup()
            if (settleMs > 0) {
                waitForStableWindow(bot, result, { settleMs, maxSettleMs }).then(resolve, reject)
            } else {
                resolve(result)
            }
        }

        const fail = (err) => {
            if (settled) return
            settled = true
            cleanup()
            reject(err)
        }

        const onOpen = (newWin) => finish(newWin)
        bot.once('windowOpen', onOpen)

        pollTimer = setInterval(() => {
            if (!bot.currentWindow) return
            const curFp = windowFingerprint(bot.currentWindow)
            if (curFp && curFp !== beforeFp) {
                finish(bot.currentWindow)
            }
        }, 120)

        const timer = setTimeout(() => {
            fail(new Error('Timeout window change'))
        }, timeoutMs)

        if (typeof trigger === 'function') {
            try {
                trigger()
            } catch (err) {
                fail(err)
            }
        }
    })
}

export function readWindowSlots(win, { excludeIds = DECOR_IDS } = {}) {
    if (!win || !Array.isArray(win.slots)) return []
    const out = []
    const limit = Math.min(Math.max(0, Number(win.inventoryStart) || 0), win.slots.length)
    for (let i = 0; i < limit; i++) {
        const it = win.slots[i]
        if (!it || excludeIds?.has(it.name)) continue
        out.push({
            slot: i,
            id: it.name,
            name: extractDisplayName(it),
            count: it.count,
            lore: extractLoreLines(it)
        })
    }
    return out
}
