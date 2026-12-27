import { writeJsonAtomic } from '../fsUtil.js'
import { dataPath } from '../storage.js'
import { parseCompactNumber } from '../utils/number.js'
import { extractCompoundText, stripMcFormatting } from '../mc/text.js'
import {
    DECOR_IDS,
    readWindowSlots,
    safeClickWindow,
    sleep,
    waitForWindow,
    waitForWindowOrUpdate,
    windowFingerprint
} from '../mc/window.js'

const NAV_IDS = new Set([...DECOR_IDS, 'arrow', 'barrier', 'player_head'])
const NAV_TEXT_RE = /\b(return|back|kembali|next|prev|previous|close|page|halaman)\b/i
const LOCKED_TITLE_RE = /quest\s*locked|\blocked\b/i
const LOCKED_LORE_RE = /not completed the requirements|to be completed to unlock/i

export function parseServerQuestCategories(entries = []) {
    const categories = []
    for (const entry of entries || []) {
        if (!entry || NAV_IDS.has(entry.id)) continue
        const name = String(entry.name || '').trim()
        if (!name || NAV_TEXT_RE.test(name)) continue
        const lore = Array.isArray(entry.lore) ? entry.lore : []
        categories.push({
            slot: entry.slot,
            id: entry.id,
            name,
            description: lore.join(' | ').trim()
        })
    }
    return categories
}

export function parseServerQuestList(entries = [], category = '') {
    const quests = []
    let unparsedCount = 0

    for (const entry of entries || []) {
        if (!entry || NAV_IDS.has(entry.id)) continue
        const name = String(entry.name || '').trim()
        const lore = Array.isArray(entry.lore) ? entry.lore : []
        if (!name && lore.length === 0) continue
        if (NAV_TEXT_RE.test(name)) continue

        const locked = LOCKED_TITLE_RE.test(name) || lore.some((l) => LOCKED_LORE_RE.test(String(l || '')))
        let reward = ''
        let reward_num = null
        let requirement = ''
        const descLines = []

        for (let i = 0; i < lore.length; i++) {
            const line = String(lore[i] || '').trim()
            if (!line) continue
            if (/^hadiah\s*:/i.test(line)) {
                reward = line.replace(/^hadiah\s*:/i, '').trim()
                const amtMatch = reward.match(/\$\s*([0-9][0-9,]*(?:\.[0-9]+)?(?:\s*[kmb](?![A-Za-z0-9_]))?)/i)
                if (amtMatch) reward_num = parseCompactNumber(amtMatch[1])
                continue
            }
            if (/^requires\s*:/i.test(line)) {
                const reqParts = [line.replace(/^requires\s*:/i, '').trim()]
                for (let j = i + 1; j < lore.length; j++) {
                    const nextLine = String(lore[j] || '').trim()
                    if (!nextLine || /^to be completed to unlock/i.test(nextLine)) break
                    reqParts.push(nextLine)
                }
                requirement = reqParts.filter(Boolean).join(' ')
                continue
            }
            if (/click to start|not completed the requirements|to be completed to unlock/i.test(line)) continue
            descLines.push(line)
        }

        if (!locked && !reward && descLines.length === 0) {
            unparsedCount++
        }

        quests.push({
            slot: entry.slot,
            id: entry.id,
            category,
            name,
            locked,
            reward,
            reward_num,
            requirement,
            description: descLines.join(' | ')
        })
    }

    return { quests, unparsedCount }
}

function findReturnButton(win) {
    const size = Math.min(Math.max(0, Number(win?.inventoryStart) || 0), Array.isArray(win?.slots) ? win.slots.length : 0)
    const bottomStart = Math.max(0, size - 9)
    const entries = readWindowSlots(win, { excludeIds: DECOR_IDS }).filter((e) => e.slot >= bottomStart)
    const byText = entries.find((e) => {
        const text = `${e.name} ${(e.lore || []).join(' ')}`
        return /\b(return|back|kembali)\b/i.test(text) && !/\b(next|prev|previous)\b/i.test(text)
    })
    if (byText) return byText
    return entries.find((e) => {
        if (e.id !== 'arrow') return false
        const text = `${e.name} ${(e.lore || []).join(' ')}`
        return !/\b(next|prev|previous)\b/i.test(text)
    }) || null
}

const QUEST_LIST_TITLE_RE = /\bdaftar\s*quest\b/i
const QUEST_ITEM_LORE_RE = /click\s+to\s+start|not\s+completed\s+the\s+requirements|to\s+be\s+completed\s+to\s+unlock/i

export function isQuestCategoryScreen(win) {
    if (!win || !Array.isArray(win.slots)) return false
    const title = stripMcFormatting(extractCompoundText(win.title).join(' '))
    if (title && QUEST_LIST_TITLE_RE.test(title)) return false
    const entries = readWindowSlots(win, { excludeIds: DECOR_IDS })
    for (const entry of entries) {
        if (LOCKED_TITLE_RE.test(String(entry.name || ''))) return false
        const lore = Array.isArray(entry.lore) ? entry.lore : []
        if (lore.some((l) => QUEST_ITEM_LORE_RE.test(String(l || '')))) return false
    }
    return true
}

export async function fetchServerQuests(bot, {
    cmd = '/quests',
    onProgress = () => {},
    filePath = null,
    delayMs = 450,
    settleMs = 180
} = {}) {
    let aborted = false
    let abortReject = null
    const abortPromise = new Promise((_, reject) => { abortReject = reject })
    abortPromise.catch(() => {})

    const onDisconnect = () => {
        if (aborted) return
        aborted = true
        abortReject(new Error('Disconnected during server quests fetch'))
    }
    const assertConnected = () => {
        if (aborted) throw new Error('Disconnected during server quests fetch')
    }
    const raceAbort = (promise) => {
        assertConnected()
        return Promise.race([promise, abortPromise])
    }

    bot.once?.('end', onDisconnect)
    bot.once?.('kicked', onDisconnect)

    const quests = []
    const safetyBlocks = []
    let categories = []
    let unparsedCount = 0

    async function reopenCategories() {
        assertConnected()
        if (bot.currentWindow) {
            try { bot.closeWindow(bot.currentWindow) } catch (_) {}
            await sleep(delayMs)
        }
        assertConnected()
        return raceAbort(waitForWindow(bot, 7000, () => bot.chat(cmd), { settleMs }))
    }

    try {
        onProgress(`[QUESTS] Opening ${cmd}...`)
        let catWin = await reopenCategories()
        if (!isQuestCategoryScreen(catWin)) {
            const msg = '[QUESTS-SAFETY] /quests did not open category menu; aborting safely.'
            safetyBlocks.push(msg)
            onProgress(msg)
            return { captured_at: new Date().toISOString(), categories: [], quests: [], unparsedCount: 0, safetyBlocks }
        }
        categories = parseServerQuestCategories(readWindowSlots(catWin))

        for (let cIdx = 0; cIdx < categories.length; cIdx++) {
            const cat = categories[cIdx]
            await sleep(delayMs)
            assertConnected()

            if (!isQuestCategoryScreen(catWin)) {
                const msg = `[QUESTS-SAFETY] Expected category menu before ${cat.name}; stopping safely.`
                safetyBlocks.push(msg)
                onProgress(msg)
                break
            }

            const catSlots = catWin.slots || []
            let targetSlot = cat.slot
            if (!catSlots[targetSlot] || catSlots[targetSlot].name !== cat.id) {
                const fresh = readWindowSlots(catWin).find((e) => e.id === cat.id && e.name === cat.name)
                if (fresh) targetSlot = fresh.slot
                else continue
            }

            try {
                const listWin = await raceAbort(waitForWindowOrUpdate(
                    bot, catWin, 5500,
                    () => safeClickWindow(bot, catWin, targetSlot, { expectedId: cat.id }),
                    { settleMs }
                ))
                const parsed = parseServerQuestList(readWindowSlots(listWin), cat.name)
                quests.push(...parsed.quests)
                unparsedCount += parsed.unparsedCount
                onProgress(`[QUESTS] ${cat.name}: ${parsed.quests.length} quests`)

                if (cIdx >= categories.length - 1) continue

                const retBtn = findReturnButton(listWin)
                await sleep(delayMs)
                assertConnected()
                if (retBtn) {
                    const prevFp = windowFingerprint(listWin)
                    const backWin = await raceAbort(waitForWindowOrUpdate(
                        bot, listWin, 5000,
                        () => safeClickWindow(bot, listWin, retBtn.slot, { expectedId: retBtn.id, allowActionLore: true }),
                        { settleMs }
                    ))
                    if (windowFingerprint(backWin) !== prevFp && isQuestCategoryScreen(backWin)) {
                        catWin = backWin
                    } else {
                        catWin = await reopenCategories()
                    }
                } else {
                    catWin = await reopenCategories()
                }
            } catch (err) {
                if (aborted) throw err
                onProgress(`[QUESTS-SKIP] ${cat.name}: ${err.message}`)
                try {
                    catWin = await reopenCategories()
                } catch (navErr) {
                    if (aborted) throw navErr
                    break
                }
            }
        }

        if (bot.currentWindow) {
            try { bot.closeWindow(bot.currentWindow) } catch (_) {}
        }
    } finally {
        bot.removeListener?.('end', onDisconnect)
        bot.removeListener?.('kicked', onDisconnect)
    }

    const payload = {
        captured_at: new Date().toISOString(),
        categories,
        quests,
        unparsedCount,
        safetyBlocks
    }

    if (quests.length > 0) {
        writeJsonAtomic(filePath || dataPath('server_quests_dump.json'), payload)
    }

    return payload
}
