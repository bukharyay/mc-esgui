import { readJsonSafe, writeJsonAtomic } from '../fsUtil.js'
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

const SKIP_IDS = new Set([...DECOR_IDS, 'arrow', 'barrier', 'player_head'])

function round2(n) {
    return Number((Number(n) || 0).toFixed(2))
}

function pad2(n) {
    return String(n).padStart(2, '0')
}

function parseDayAndTime(loreLines = [], now = new Date()) {
    for (const line of loreLines) {
        const m = String(line || '').match(/(\d{1,2})\/(\d{1,2})(?:\s+(\d{1,2}:\d{2}))?/)
        if (!m) continue
        const day = Number(m[1])
        const month = Number(m[2])
        const time = m[3] || ''
        if (!Number.isInteger(day) || !Number.isInteger(month) || day < 1 || day > 31 || month < 1 || month > 12) {
            continue
        }
        const nowMonth = now.getMonth() + 1
        const year = month > nowMonth + 1 ? now.getFullYear() - 1 : now.getFullYear()
        const dayKey = `${year}-${pad2(month)}-${pad2(day)}`
        const dateLabel = time ? `${pad2(day)}/${pad2(month)} ${time}` : `${pad2(day)}/${pad2(month)}`
        return { dayKey, time, dateLabel }
    }
    return { dayKey: '', time: '', dateLabel: '' }
}

function parseAmount(loreLines = [], type) {
    for (const line of loreLines) {
        const m = String(line || '').match(/([+-])\s*\$\s*([0-9][0-9,]*(?:\.[0-9]+)?(?:\s*[kmb](?![A-Za-z0-9_]))?)/i)
        if (!m) continue
        const val = parseCompactNumber(m[2])
        if (val == null) continue
        const sign = m[1] === '-' ? -1 : 1
        return {
            amount: round2(sign * Math.abs(val)),
            absAmount: round2(Math.abs(val))
        }
    }
    // Fallback if no explicit sign is present on a currency line
    for (const line of loreLines) {
        const m = String(line || '').match(/\$\s*([0-9][0-9,]*(?:\.[0-9]+)?(?:\s*[kmb](?![A-Za-z0-9_]))?)/i)
        if (!m) continue
        const val = parseCompactNumber(m[1])
        if (val == null) continue
        const abs = round2(Math.abs(val))
        return {
            amount: type === 'buy' || type === 'transfer_out' ? -abs : abs,
            absAmount: abs
        }
    }
    return null
}

export function parseRiwayatEntries(entries = [], now = new Date(), keyCounts = new Map()) {
    const items = []
    let unparsedCount = 0
    const unparsedSamples = []

    const pushSample = (entry, name, lore) => {
        if (unparsedSamples.length >= 10) return
        unparsedSamples.push({
            slot: entry.slot ?? null,
            id: entry.id || '',
            name: name.slice(0, 80),
            lore: lore.slice(0, 4).map((l) => String(l || '').slice(0, 80))
        })
    }

    for (const entry of entries || []) {
        if (!entry || SKIP_IDS.has(entry.id)) continue
        const name = String(entry.name || '').trim()
        const lore = Array.isArray(entry.lore) ? entry.lore : []
        if (!name && lore.length === 0) continue

        const titleMatch = name.match(/^(Beli|Jual)\s+(\d+)\s*x\s+(.+)$/i)
        const transferMatch = !titleMatch ? name.match(/^(Kirim\s+ke|Terima\s+dari)\s+(.+)$/i) : null
        if (!titleMatch && !transferMatch) {
            if (!/\b(next|prev|previous|back|return|kembali|close|page)\b/i.test(name)) {
                unparsedCount++
                pushSample(entry, name, lore)
            }
            continue
        }

        const isTransfer = Boolean(transferMatch)
        const type = isTransfer
            ? (/^kirim/i.test(transferMatch[1]) ? 'transfer_out' : 'transfer_in')
            : (/^beli$/i.test(titleMatch[1]) ? 'buy' : 'sell')
        const qty = isTransfer ? 1 : Number(titleMatch[2])
        const item = isTransfer ? name : titleMatch[3].trim()
        const counterparty = isTransfer ? transferMatch[2].trim() : null
        const mixed = isTransfer ? false : /campuran/i.test(item)
        const amt = parseAmount(lore, type)
        if (!amt) {
            unparsedCount++
            pushSample(entry, name, lore)
            continue
        }

        const { dayKey, time, dateLabel } = parseDayAndTime(lore, now)
        const baseKey = `${type}|${qty}|${item}|${amt.amount}|${dayKey}|${time || dateLabel}`
        const seen = (keyCounts.get(baseKey) || 0) + 1
        keyCounts.set(baseKey, seen)
        const key = seen > 1 ? `${baseKey}#${seen}` : baseKey
        items.push({
            key,
            slot: entry.slot ?? null,
            id: entry.id || '',
            type,
            qty,
            item,
            ...(counterparty ? { counterparty } : {}),
            mixed,
            amount: amt.amount,
            absAmount: amt.absAmount,
            dayKey,
            time,
            dateLabel,
            lore
        })
    }

    return { items, unparsedCount, unparsedSamples }
}

function itemSortStamp(item) {
    const day = String(item?.dayKey || '0000-00-00')
    const time = String(item?.time || '00:00')
    return `${day} ${time}`
}

export function mergeRiwayatItems(existing = [], incoming = []) {
    const map = new Map()
    for (const item of [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])]) {
        if (!item || !item.key) continue
        map.set(item.key, item)
    }
    return [...map.values()].sort((a, b) => itemSortStamp(b).localeCompare(itemSortStamp(a)))
}

export function summarizeRiwayat(items = []) {
    let totalBuy = 0
    let totalSell = 0
    let totalTransferIn = 0
    let totalTransferOut = 0
    let countBuy = 0
    let countSell = 0
    let countTransferIn = 0
    let countTransferOut = 0
    const dayMap = new Map()
    const expenseMap = new Map()
    const incomeMap = new Map()

    for (const it of Array.isArray(items) ? items : []) {
        if (!it) continue
        const abs = Number.isFinite(it.absAmount) ? it.absAmount : Math.abs(Number(it.amount) || 0)
        const day = it.dayKey || 'unknown'
        if (!dayMap.has(day)) {
            dayMap.set(day, { dayKey: day, buy: 0, sell: 0, transferIn: 0, transferOut: 0, net: 0, count: 0 })
        }
        const dayBucket = dayMap.get(day)
        dayBucket.count += 1

        if (it.type === 'buy') {
            totalBuy += abs
            countBuy += 1
            dayBucket.buy += abs
            const label = it.mixed ? 'Campuran' : (it.item || 'Unknown')
            const prev = expenseMap.get(label) || { id: '', total: 0 }
            expenseMap.set(label, {
                id: prev.id || (it.mixed ? 'chest' : (it.id || '')),
                total: prev.total + abs
            })
        } else if (it.type === 'sell') {
            totalSell += abs
            countSell += 1
            dayBucket.sell += abs
            const label = it.mixed ? 'Campuran' : (it.item || 'Unknown')
            const prev = incomeMap.get(label) || { id: '', total: 0 }
            incomeMap.set(label, {
                id: prev.id || (it.mixed ? 'chest' : (it.id || '')),
                total: prev.total + abs
            })
        } else if (it.type === 'transfer_in') {
            totalTransferIn += abs
            countTransferIn += 1
            dayBucket.transferIn += abs
        } else if (it.type === 'transfer_out') {
            totalTransferOut += abs
            countTransferOut += 1
            dayBucket.transferOut += abs
        }
    }

    const byDay = [...dayMap.values()]
        .map((d) => ({
            dayKey: d.dayKey,
            buy: round2(d.buy),
            sell: round2(d.sell),
            transferIn: round2(d.transferIn),
            transferOut: round2(d.transferOut),
            net: round2((d.sell + d.transferIn) - (d.buy + d.transferOut)),
            count: d.count
        }))
        .sort((a, b) => b.dayKey.localeCompare(a.dayKey))

    const toTop = (m) => [...m.entries()]
        .map(([item, v]) => ({ item, id: v.id || (item === 'Campuran' ? 'chest' : ''), total: round2(v.total) }))
        .sort((a, b) => b.total - a.total)
        .slice(0, 10)

    return {
        totalBuy: round2(totalBuy),
        totalSell: round2(totalSell),
        totalTransferIn: round2(totalTransferIn),
        totalTransferOut: round2(totalTransferOut),
        netCashflow: round2((totalSell + totalTransferIn) - (totalBuy + totalTransferOut)),
        countBuy,
        countSell,
        countTransferIn,
        countTransferOut,
        byDay,
        topExpenses: toTop(expenseMap),
        topIncome: toTop(incomeMap)
    }
}

function findNextPageButton(win) {
    const size = win?.inventoryStart ?? 0
    const bottomStart = Math.max(0, size - 9)
    for (let i = bottomStart; i < size; i++) {
        const entry = readWindowSlots({ inventoryStart: i + 1, slots: win.slots }).find((s) => s.slot === i)
        if (!entry) continue
        const text = `${entry.name} ${(entry.lore || []).join(' ')}`
        if (/\b(back|prev|previous|return|kembali|close)\b/i.test(text)) continue
        if (/next|selanjutnya|berikut/i.test(text) || (entry.id === 'arrow' && i >= size - 4)) {
            return entry
        }
    }
    return null
}

const RIWAYAT_TITLE_RE = /\b(riwayat|transaksi|history)\b/i

function assertRiwayatTitle(win) {
    const title = stripMcFormatting(extractCompoundText(win?.title).join(' ')).trim()
    if (title && !RIWAYAT_TITLE_RE.test(title)) {
        throw new Error(`Unexpected riwayat window title: "${title}"`)
    }
}

export async function fetchRiwayat(bot, {
    cmd = '/riwayat',
    onProgress = () => {},
    filePath = dataPath('riwayat_dump.json'),
    now = new Date(),
    maxPages = 10,
    settleMs = 180
} = {}) {
    let aborted = false
    let abortReject = null
    const abortPromise = new Promise((_, reject) => { abortReject = reject })
    abortPromise.catch(() => {})

    const onDisconnect = () => {
        if (aborted) return
        aborted = true
        abortReject(new Error('Disconnected during riwayat fetch'))
    }
    const assertConnected = () => {
        if (aborted) throw new Error('Disconnected during riwayat fetch')
    }
    const raceAbort = (promise) => {
        assertConnected()
        return Promise.race([promise, abortPromise])
    }

    bot.once?.('end', onDisconnect)
    bot.once?.('kicked', onDisconnect)

    const visited = new Set()
    const keyCounts = new Map()
    const collected = []
    let unparsedCount = 0
    const unparsedSamples = []

    try {
        if (bot.currentWindow) {
            try { bot.closeWindow(bot.currentWindow) } catch (_) {}
            await sleep(300)
        }
        assertConnected()

        onProgress(`[RIWAYAT] Opening ${cmd}...`)
        let curWin = await raceAbort(waitForWindow(bot, 7000, () => bot.chat(cmd), { settleMs }))
        assertRiwayatTitle(curWin)

        for (let page = 1; page <= maxPages; page++) {
            assertConnected()
            try {
                assertRiwayatTitle(curWin)
            } catch (titleErr) {
                if (page === 1) throw titleErr
                onProgress(`[RIWAYAT-SAFETY] p.${page}: ${titleErr.message}`)
                break
            }
            const fp = windowFingerprint(curWin)
            if (visited.has(fp)) break
            visited.add(fp)

            const entries = readWindowSlots(curWin)
            const parsed = parseRiwayatEntries(entries, now, keyCounts)
            collected.push(...parsed.items)
            unparsedCount += parsed.unparsedCount
            for (const sample of parsed.unparsedSamples || []) {
                if (unparsedSamples.length < 10) unparsedSamples.push(sample)
            }
            onProgress(`[RIWAYAT] p.${page} parsed=${parsed.items.length} unparsed=${parsed.unparsedCount}`)
            if ((parsed.unparsedSamples || []).length > 0) {
                for (const s of parsed.unparsedSamples) {
                    onProgress(`[RIWAYAT-UNPARSED] slot=${s.slot} id=${s.id} name="${s.name}"`)
                }
            }

            const nextBtn = findNextPageButton(curWin)
            if (!nextBtn) break

            await sleep(600)
            assertConnected()
            try {
                const nextWin = await raceAbort(waitForWindowOrUpdate(
                    bot, curWin, 4500,
                    () => safeClickWindow(bot, curWin, nextBtn.slot, { expectedId: nextBtn.id, forbidGlassPane: false }),
                    { settleMs }
                ))
                if (windowFingerprint(nextWin) === fp) break
                curWin = nextWin
            } catch (err) {
                if (aborted) throw err
                onProgress(`[RIWAYAT-STOP] p.${page}: ${err.message}`)
                break
            }
        }

        if (bot.currentWindow) {
            try { bot.closeWindow(bot.currentWindow) } catch (_) {}
        }
    } finally {
        bot.removeListener?.('end', onDisconnect)
        bot.removeListener?.('kicked', onDisconnect)
    }

    if (collected.length === 0) {
        throw new Error('Riwayat returned 0 entries; keeping existing data/ file.')
    }

    const existing = readJsonSafe(filePath, { items: [] })
    const items = mergeRiwayatItems(existing?.items || [], collected)
    const summary = summarizeRiwayat(items)
    const payload = {
        captured_at: now.toISOString(),
        items,
        summary,
        unparsedCount,
        unparsedSamples
    }
    writeJsonAtomic(filePath, payload)
    onProgress(`[RIWAYAT] Done: ${items.length} total entries saved.`)
    return payload
}
