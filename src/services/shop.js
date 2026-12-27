import fs from 'node:fs'
import { extractCompoundText, extractDisplayName, extractLoreLines, stripMcFormatting } from '../mc/text.js'
import {
    DECOR_IDS,
    safeClickWindow,
    sleep,
    windowFingerprint,
    waitForWindow,
    waitForWindowOrUpdate
} from '../mc/window.js'
import { parseBalanceFromText, parseCompactNumber } from '../mc/connection.js'
import { HISTORY_DIR, dataPath, writeJsonAtomic, writeTextAtomic } from '../storage.js'
import { saveShopSnapshot } from './history.js'
import { discoverShopSections } from './discovery.js'

const SECTION_SLOTS = [12, 20, 24, 28, 30, 34, 40]

function extractAmount(line) {
    const text = String(line || '')
    const currencyMatch = text.match(/\$\s*([0-9][0-9,]*(?:\.[0-9]+)?(?:\s*[kmb](?![A-Za-z0-9_]))?)/i)
    if (currencyMatch) return parseCompactNumber(currencyMatch[1])
    const m = text.match(/([0-9][0-9,]*(?:\.[0-9]+)?(?:\s*[kmb](?![A-Za-z0-9_]))?)/i)
    return m ? parseCompactNumber(m[1]) : null
}

export function parsePrices(lines = []) {
    let buy = null
    let sell = null
    let cannotBuy = false
    let cannotSell = false
    let mode = null

    for (const rawLine of lines) {
        const line = String(rawLine || '').trim()
        if (!line) continue

        if (/cannot be bought/i.test(line)) {
            cannotBuy = true
            buy = null
            mode = null
            continue
        }
        if (/cannot be sold/i.test(line)) {
            cannotSell = true
            sell = null
            mode = null
            continue
        }

        if (/^buy\s*price\b|^buy\b|^beli\b/i.test(line)) {
            const inline = extractAmount(line)
            if (inline != null && !cannotBuy) {
                buy = inline
                mode = null
            } else {
                mode = 'buy'
            }
            continue
        }

        if (/^sell\s*price\b|^sell\b|^jual\b/i.test(line)) {
            const inline = extractAmount(line)
            if (inline != null && !cannotSell) {
                sell = inline
                mode = null
            } else {
                mode = 'sell'
            }
            continue
        }

        if (/^usage\b|^stock\b|^limit\b/i.test(line)) {
            mode = null
            continue
        }

        if (mode === 'buy' && !cannotBuy) {
            const val = extractAmount(line)
            if (val != null) {
                buy = val
                mode = null
            }
        } else if (mode === 'sell' && !cannotSell) {
            const val = extractAmount(line)
            if (val != null) {
                sell = val
                mode = null
            }
        }
    }

    const buyable = !cannotBuy && buy != null
    const sellable = !cannotSell && sell != null
    return {
        buy: buyable ? buy : null,
        sell: sellable ? sell : null,
        buyable,
        sellable
    }
}

export function normalizeShop(rawItems = []) {
    return rawItems.map((item) => {
        const joined = (item.lore || []).join(' | ')
        const buyable = item.buyable !== false && !/cannot be bought/i.test(joined) && item.buy != null
        const sellable = item.sellable !== false && !/cannot be sold/i.test(joined) && item.sell != null
        const count = item.count || 1
        const buy = buyable ? item.buy : null
        const sell = sellable ? item.sell : null

        return {
            path: item.path,
            page: item.page ?? 1,
            slot: item.slot,
            id: item.id,
            displayName: item.displayName,
            count,
            buyable,
            sellable,
            buy_total: buy,
            sell_total: sell,
            buy_unit: buy != null ? Number((buy / count).toFixed(4)) : null,
            sell_unit: sell != null ? Number((sell / count).toFixed(4)) : null,
            sell_to_buy_ratio: buy && sell ? Number((sell / buy).toFixed(4)) : null
        }
    })
}

export function searchShop(normalized = [], { query = '', filter = 'all' } = {}) {
    const q = String(query || '').trim().toLowerCase()
    return normalized.filter((item) => {
        if (filter === 'buyable' && !item.buyable) return false
        if (filter === 'sellable' && !item.sellable) return false
        if (!q) return true
        return (
            String(item.displayName || '').toLowerCase().includes(q) ||
            String(item.id || '').toLowerCase().includes(q) ||
            String(item.path || '').toLowerCase().includes(q)
        )
    })
}

export function toShopCsv(rows = []) {
    const headers = ['path', 'page', 'slot', 'id', 'displayName', 'count', 'buyable', 'buy', 'sellable', 'sell']
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
    return [
        headers.join(','),
        ...rows.map((r) => [
            r.path, r.page, r.slot, r.id, r.displayName, r.count,
            r.buyable, r.buy, r.sellable, r.sell
        ].map(esc).join(','))
    ].join('\n')
}

function isMainMenu(win) {
    const ids = SECTION_SLOTS.map((s) => win?.slots?.[s]?.name).filter(Boolean)
    return ids.length >= 5 && win?.slots?.[45]?.name === 'player_head'
}

function isPriceLore(lore) {
    return lore.some((l) => /buy price|sell price|cannot be bought|cannot be sold/i.test(l))
}

const TX_TITLE_RE = /\b(buying|selling|confirm|transaction|choose amount|select amount|purchase|buy\s+stack|sell\s+stack|buy\s+item|sell\s+item|quantity|beli|jual)\b/i
const TX_BUTTON_RE = /\b(confirm|cancel|konfirmasi|batal|buy\s+more|sell\s+more|buy\s+stacks?|sell\s+stacks?|buy\s+all|sell\s+all|buy\s+\d+|sell\s+\d+|fill\s+inventory|add\s+\d+|remove\s+\d+|set\s+to\s+\d+)\b/i

export function isTransactionScreen(win) {
    if (!win || !Array.isArray(win.slots)) return false
    const title = stripMcFormatting(extractCompoundText(win.title).join(' '))
    if (title && TX_TITLE_RE.test(title)) return true

    const size = Math.min(Math.max(0, Number(win.inventoryStart) || 0), win.slots.length)
    const bodyLimit = Math.max(0, size - 9)
    let hasPriced = false
    let hasTxButton = false
    let hasNonDecorPane = false
    let hasPaperOrChest = false

    for (let i = 0; i < size; i++) {
        const it = win.slots[i]
        if (!it || DECOR_IDS.has(it.name)) continue
        const name = extractDisplayName(it)
        const lore = extractLoreLines(it)
        if (isPriceLore(lore)) hasPriced = true
        if (i < bodyLimit) {
            if (TX_BUTTON_RE.test(name)) hasTxButton = true
            if (String(it.name || '').endsWith('_stained_glass_pane')) hasNonDecorPane = true
            if (it.name === 'paper' || it.name === 'chest') hasPaperOrChest = true
        }
    }

    if (hasTxButton) return true
    if (
        size === 45 &&
        win.slots[36]?.name === 'player_head' &&
        win.slots[44]?.name === 'arrow' &&
        !hasPriced &&
        (hasNonDecorPane || hasPaperOrChest)
    ) {
        return true
    }
    return false
}

function isNextButton(slot, item, name, lore, size) {
    const text = `${name} ${lore.join(' ')}`
    if (/\b(back|previous|prev|return|close|main menu|balance|search)\b/i.test(text)) return false
    if (/\bnext(\s*page)?\b|page\s*\d+\s*\/\s*\d+|halaman\s*berikut/i.test(text)) return true
    if (slot === size - 4 && (item.name === 'arrow' || item.name === 'spectral_arrow')) return true
    return false
}

function isBackOrPrevButton(item, name, lore) {
    const text = `${name} ${lore.join(' ')}`
    if (/\b(back|previous|prev|return|close|main menu)\b/i.test(text)) return true
    if (item.name === 'player_head' && /balance|saldo/i.test(text)) return true
    return false
}

function findNextButton(win, size) {
    const bottomStart = Math.max(0, size - 9)
    for (let i = bottomStart; i < size; i++) {
        const it = win.slots[i]
        if (!it || DECOR_IDS.has(it.name)) continue
        const name = extractDisplayName(it)
        const lore = extractLoreLines(it)
        if (isNextButton(i, it, name, lore, size)) {
            return { slot: i, id: it.name, name }
        }
    }
    return null
}

function snapshotNav(win) {
    const out = []
    const size = win.inventoryStart
    const bottomStart = Math.max(0, size - 9)
    for (let i = 0; i < size; i++) {
        const it = win.slots[i]
        if (!it || DECOR_IDS.has(it.name)) continue
        const name = extractDisplayName(it)
        const lore = extractLoreLines(it)
        if (i >= bottomStart || it.name === 'arrow' || isBackOrPrevButton(it, name, lore)) {
            out.push({ slot: i, id: it.name, name, lore })
        }
    }
    return out
}

const ROOT_SKIP_IDS = new Set([
    'player_head',
    'arrow',
    'spectral_arrow',
    'barrier',
    'nether_star',
    'compass',
    'book',
    'paper',
    'writable_book',
    'knowledge_book'
])

function findRootSections(win) {
    const size = win?.inventoryStart ?? 0
    const bottomStart = Math.max(0, size - 9)
    const dynamic = []
    for (let i = 0; i < bottomStart; i++) {
        const it = win?.slots?.[i]
        if (!it || DECOR_IDS.has(it.name)) continue
        if (it.name.endsWith('_stained_glass_pane') || ROOT_SKIP_IDS.has(it.name)) continue
        const name = extractDisplayName(it)
        const lore = extractLoreLines(it)
        if (isBackOrPrevButton(it, name, lore)) continue
        if (isNextButton(i, it, name, lore, size)) continue
        dynamic.push({ slot: i, id: it.name, name })
    }
    if (dynamic.length > 0) return dynamic
    return SECTION_SLOTS
        .map((slot) => {
            const it = win?.slots?.[slot]
            if (!it) return null
            return { slot, id: it.name, name: extractDisplayName(it) }
        })
        .filter(Boolean)
}

export async function crawlShop(bot, {
    onProgress = () => {},
    onBalance = () => {},
    historyDir = HISTORY_DIR,
    shopCmd = '/shop',
    discoverSectionsFn = discoverShopSections,
    settleMs = 180,
    retryDelayMs = 450,
    stepTimeoutMs = 5500,
    previousCatalog = null
} = {}) {
    const catalog = []
    const seenItems = new Set()
    const visitedWindows = new Set()
    const navDebug = []
    const safetyBlocks = []
    const skippedPaths = new Set()
    const partialWarnings = []
    let sectionsDiscovered = []

    const isSafetyError = (err) => /^Unsafe click blocked/i.test(String(err?.message || ''))
    const loadPreviousCatalog = () => {
        if (Array.isArray(previousCatalog)) return previousCatalog
        try {
            const p = dataPath('shop_catalog_clean.json')
            if (fs.existsSync(p)) {
                const parsed = JSON.parse(fs.readFileSync(p, 'utf8'))
                if (Array.isArray(parsed)) return parsed
            }
        } catch (_) {}
        return []
    }

    let aborted = false
    let abortReject = null
    const abortPromise = new Promise((_, reject) => { abortReject = reject })
    abortPromise.catch(() => {})

    const onDisconnect = () => {
        if (aborted) return
        aborted = true
        abortReject(new Error('Disconnected during shop crawl'))
    }

    function assertConnected() {
        if (aborted) throw new Error('Disconnected during shop crawl')
    }

    function raceAbort(promise) {
        assertConnected()
        return Promise.race([promise, abortPromise])
    }

    bot.once?.('end', onDisconnect)
    bot.once?.('kicked', onDisconnect)

    async function reopenCommand(cmd = shopCmd) {
        assertConnected()
        if (bot.currentWindow) {
            try { bot.closeWindow(bot.currentWindow) } catch (_) {}
            await sleep(550)
        }
        assertConnected()
        return raceAbort(waitForWindow(bot, Math.max(stepTimeoutMs, 100), () => bot.chat(cmd), { settleMs }))
    }

    async function reopenMainMenu() {
        return reopenCommand(shopCmd)
    }

    function blockIfTransaction(win, label) {
        if (!isTransactionScreen(win)) return false
        const msg = `[SHOP-SAFETY] Blocked transaction screen at ${label}`
        safetyBlocks.push(msg)
        onProgress(msg)
        try {
            if (bot.currentWindow) bot.closeWindow(bot.currentWindow)
        } catch (_) {}
        return true
    }

    async function navigateToPath(navPath, rootCmd = shopCmd) {
        let cur = await reopenCommand(rootCmd)
        for (const step of navPath) {
            if (step.slot === -1) continue
            if (blockIfTransaction(cur, `nav/${step.id}`)) {
                throw new Error(`Unsafe click blocked: transaction screen at nav/${step.id}`)
            }
            await sleep(850)
            assertConnected()
            let idx = step.slot
            const curItem = cur.slots[idx]
            if (!curItem || curItem.name !== step.id) {
                idx = cur.slots
                    .slice(0, cur.inventoryStart)
                    .findIndex((s) => s && s.name === step.id && extractDisplayName(s) === step.name)
                if (idx === -1) {
                    idx = cur.slots
                        .slice(0, cur.inventoryStart)
                        .findIndex((s) => s && s.name === step.id)
                }
            }
            if (idx === -1) {
                throw new Error(`Cannot re-find path step ${step.name} (${step.id})`)
            }
            cur = await raceAbort(waitForWindowOrUpdate(
                bot, cur, stepTimeoutMs,
                () => safeClickWindow(bot, cur, idx, { expectedId: step.id }),
                { settleMs }
            ))
            if (blockIfTransaction(cur, `nav-after/${step.id}`)) {
                throw new Error(`Unsafe click blocked: transaction screen after nav/${step.id}`)
            }
        }
        return cur
    }

    async function walk(win, navPath, depth = 0, rootCmd = shopCmd) {
        if (depth > 4) return
        const pathPrefix = navPath.map((s) => s.id).join('/')
        let curWin = win
        let page = 1

        while (page <= 30) {
            assertConnected()
            if (blockIfTransaction(curWin, `${pathPrefix} p.${page}`)) {
                return
            }
            const fp = windowFingerprint(curWin)
            if (visitedWindows.has(fp)) break
            visitedWindows.add(fp)

            const size = curWin.inventoryStart
            const bottomStart = Math.max(0, size - 9)
            const subfolders = []
            let nextBtn = null
            let pagePriced = 0

            const navs = snapshotNav(curWin)
            if (navs.length) {
                navDebug.push({ path: pathPrefix, page, size, navs })
            }

            for (let i = 0; i < size; i++) {
                const it = curWin.slots[i]
                if (!it || DECOR_IDS.has(it.name)) continue
                const name = extractDisplayName(it)
                const lore = extractLoreLines(it)

                if (isPriceLore(lore)) {
                    const prices = parsePrices(lore)
                    const key = `${pathPrefix}|${page}|${i}|${it.name}|${name}|${it.count}|${prices.buy}|${prices.sell}`
                    if (!seenItems.has(key)) {
                        seenItems.add(key)
                        catalog.push({
                            path: pathPrefix,
                            page,
                            slot: i,
                            id: it.name,
                            displayName: name,
                            count: it.count,
                            ...prices,
                            lore
                        })
                        pagePriced++
                    }
                    continue
                }

                if (isNextButton(i, it, name, lore, size)) {
                    nextBtn = { slot: i, id: it.name, name }
                    continue
                }

                if (i >= bottomStart) continue
                if (String(it.name || '').endsWith('_stained_glass_pane')) continue
                if (it.name === 'arrow' || it.name === 'nether_star' || it.name === 'player_head' || it.name === 'blue_stained_glass_pane') continue
                if (isBackOrPrevButton(it, name, lore)) continue

                subfolders.push({ slot: i, id: it.name, name })
            }

            onProgress(`[SHOP] ${pathPrefix} p.${page} | priced=${pagePriced} | sub=${subfolders.length}`)

            let navFailed = false
            for (let subIdx = 0; subIdx < subfolders.length; subIdx++) {
                const sub = subfolders[subIdx]
                const subPath = `${pathPrefix}/${sub.id}`
                await sleep(950)
                assertConnected()
                try {
                    let subWin
                    try {
                        subWin = await raceAbort(waitForWindowOrUpdate(
                            bot, curWin, stepTimeoutMs,
                            () => safeClickWindow(bot, curWin, sub.slot, { expectedId: sub.id }),
                            { settleMs }
                        ))
                    } catch (firstErr) {
                        if (aborted || isSafetyError(firstErr)) throw firstErr
                        onProgress(`[SHOP-RETRY] ${subPath}: ${firstErr.message}`)
                        await sleep(retryDelayMs)
                        assertConnected()
                        curWin = await navigateToPath(navPath, rootCmd)
                        for (let pIdx = 1; pIdx < page; pIdx++) {
                            if (blockIfTransaction(curWin, `${pathPrefix} retry re-page ${pIdx}`)) {
                                throw new Error(`Unsafe click blocked: transaction screen on re-page ${pIdx}`)
                            }
                            const nextOnPage = findNextButton(curWin, curWin.inventoryStart)
                            if (!nextOnPage) break
                            await sleep(850)
                            assertConnected()
                            curWin = await raceAbort(waitForWindowOrUpdate(
                                bot, curWin, stepTimeoutMs,
                                () => safeClickWindow(bot, curWin, nextOnPage.slot, { expectedId: nextOnPage.id, forbidGlassPane: false }),
                                { settleMs }
                            ))
                        }
                        const retryIdx = curWin.slots
                            .slice(0, curWin.inventoryStart)
                            .findIndex((s) => s && s.name === sub.id)
                        const targetSlot = (curWin.slots[sub.slot]?.name === sub.id) ? sub.slot : retryIdx
                        if (targetSlot < 0) {
                            throw new Error(`Cannot re-find subfolder ${sub.name} (${sub.id}) on retry`)
                        }
                        subWin = await raceAbort(waitForWindowOrUpdate(
                            bot, curWin, stepTimeoutMs,
                            () => safeClickWindow(bot, curWin, targetSlot, { expectedId: sub.id }),
                            { settleMs }
                        ))
                    }

                    if (isMainMenu(subWin)) {
                        curWin = await navigateToPath(navPath, rootCmd)
                        continue
                    }

                    const subFp = windowFingerprint(subWin)
                    if (!visitedWindows.has(subFp)) {
                        await walk(subWin, [...navPath, sub], depth + 1, rootCmd)
                    }

                    curWin = await navigateToPath(navPath, rootCmd)
                    for (let pIdx = 1; pIdx < page; pIdx++) {
                        if (blockIfTransaction(curWin, `${pathPrefix} re-page ${pIdx}`)) {
                            throw new Error(`Unsafe click blocked: transaction screen on re-page ${pIdx}`)
                        }
                        const nextOnPage = findNextButton(curWin, curWin.inventoryStart)
                        if (!nextOnPage) break
                        await sleep(850)
                        assertConnected()
                        curWin = await raceAbort(waitForWindowOrUpdate(
                            bot, curWin, stepTimeoutMs,
                            () => safeClickWindow(bot, curWin, nextOnPage.slot, { expectedId: nextOnPage.id, forbidGlassPane: false }),
                            { settleMs }
                        ))
                    }
                } catch (err) {
                    if (aborted) throw err
                    if (isSafetyError(err)) {
                        const sMsg = `[SHOP-SAFETY] ${subPath}: ${err.message}`
                        if (!safetyBlocks.includes(sMsg)) safetyBlocks.push(sMsg)
                        onProgress(sMsg)
                    } else {
                        skippedPaths.add(subPath)
                        onProgress(`[SHOP-SKIP] ${subPath}: ${err.message}`)
                    }
                    try {
                        curWin = await navigateToPath(navPath, rootCmd)
                    } catch (navErr) {
                        if (aborted) throw navErr
                        if (isSafetyError(navErr)) {
                            const sMsg = `[SHOP-SAFETY] ${pathPrefix} p.${page}: ${navErr.message}`
                            if (!safetyBlocks.includes(sMsg)) safetyBlocks.push(sMsg)
                            onProgress(sMsg)
                        } else {
                            for (let rem = subIdx + 1; rem < subfolders.length; rem++) {
                                skippedPaths.add(`${pathPrefix}/${subfolders[rem].id}`)
                            }
                            onProgress(`[SHOP-STOP] ${pathPrefix} p.${page}: ${navErr.message}`)
                        }
                        navFailed = true
                        break
                    }
                }
            }

            if (navFailed || blockIfTransaction(curWin, `${pathPrefix} p.${page} next`)) break

            const freshNext = nextBtn || findNextButton(curWin, curWin.inventoryStart)
            if (!freshNext) break

            await sleep(950)
            assertConnected()
            try {
                const nextWin = await raceAbort(waitForWindowOrUpdate(
                    bot, curWin, stepTimeoutMs,
                    () => safeClickWindow(bot, curWin, freshNext.slot, { expectedId: freshNext.id, forbidGlassPane: false }),
                    { settleMs }
                ))
                if (isMainMenu(nextWin)) break
                curWin = nextWin
                page++
            } catch (err) {
                if (aborted) throw err
                if (isSafetyError(err)) {
                    const sMsg = `[SHOP-SAFETY] ${pathPrefix} p.${page} next: ${err.message}`
                    if (!safetyBlocks.includes(sMsg)) safetyBlocks.push(sMsg)
                    onProgress(sMsg)
                } else {
                    skippedPaths.add(pathPrefix)
                    onProgress(`[SHOP-STOP] ${pathPrefix} p.${page}: ${err.message}`)
                }
                break
            }
        }
    }

    try {
        if (typeof discoverSectionsFn === 'function') {
            try {
                const found = await raceAbort(discoverSectionsFn(bot, shopCmd))
                if (Array.isArray(found)) sectionsDiscovered = found
            } catch (err) {
                if (aborted) throw err
            }
        }

        let mainWin = await reopenMainMenu()
        if (!mainWin || !Array.isArray(mainWin.slots)) {
            const err = new Error('Shop crawl returned 0 items; keeping existing data/ files.')
            err.safetyBlocks = safetyBlocks
            throw err
        }
        const mainFp = windowFingerprint(mainWin)
        const head = mainWin.slots[45]
        if (head) {
            const headLore = extractLoreLines(head)
            for (const l of headLore) {
                const bal = parseBalanceFromText(l)
                if (bal != null) onBalance(bal)
            }
        }

        const mainNavs = snapshotNav(mainWin)
        navDebug.push({ path: 'ROOT', page: 1, size: mainWin.inventoryStart, navs: mainNavs })

        const sections = findRootSections(mainWin)

        onProgress(`[SHOP] Found ${sections.length} root sections`)

        for (let sIdx = 0; sIdx < sections.length; sIdx++) {
            const sec = sections[sIdx]
            await sleep(950)
            assertConnected()
            try {
                const secWin = await raceAbort(waitForWindowOrUpdate(
                    bot, mainWin, 6000,
                    () => safeClickWindow(bot, mainWin, sec.slot, { expectedId: sec.id }),
                    { settleMs }
                ))
                if (isMainMenu(secWin)) continue

                await walk(secWin, [sec], 1)
                if (sIdx < sections.length - 1) {
                    mainWin = await reopenMainMenu()
                }
            } catch (err) {
                if (aborted) throw err
                if (isSafetyError(err)) {
                    const sMsg = `[SHOP-SAFETY] root/${sec.id}: ${err.message}`
                    if (!safetyBlocks.includes(sMsg)) safetyBlocks.push(sMsg)
                    onProgress(sMsg)
                } else {
                    skippedPaths.add(sec.id)
                    onProgress(`[SHOP-SKIP] root/${sec.id}: ${err.message}`)
                }
                if (sIdx < sections.length - 1) {
                    try {
                        mainWin = await reopenMainMenu()
                    } catch (navErr) {
                        if (aborted) throw navErr
                    }
                }
            }
        }

        const safeExtraSections = sectionsDiscovered.filter((s) => /^[a-z0-9_-]{1,32}$/i.test(String(s || '')))
        for (const secName of safeExtraSections) {
            const cmd = `${shopCmd} ${secName}`
            await sleep(750)
            assertConnected()
            try {
                const secWin = await reopenCommand(cmd)
                const secFp = windowFingerprint(secWin)
                if (!secFp || secFp === mainFp || isMainMenu(secWin) || visitedWindows.has(secFp)) {
                    continue
                }
                onProgress(`[SHOP] Extra section via ${cmd}`)
                await walk(secWin, [{ slot: -1, id: secName, name: secName }], 1, cmd)
            } catch (err) {
                if (aborted) throw err
                onProgress(`[SHOP-SKIP] extra/${secName}: ${err.message}`)
            }
        }

        if (bot.currentWindow) {
            try { bot.closeWindow(bot.currentWindow) } catch (_) {}
        }
    } finally {
        bot.removeListener?.('end', onDisconnect)
        bot.removeListener?.('kicked', onDisconnect)
    }

    if (catalog.length === 0) {
        const err = new Error('Shop crawl returned 0 items; keeping existing data/ files.')
        err.safetyBlocks = safetyBlocks
        throw err
    }

    if (skippedPaths.size > 0) {
        const prev = loadPreviousCatalog()
        let preserved = 0
        for (const item of prev) {
            if (!item?.path) continue
            const matchesSkipped = [...skippedPaths].some((sp) => item.path === sp || item.path.startsWith(`${sp}/`))
            if (!matchesSkipped) continue
            const key = `${item.path}|${item.page ?? 1}|${item.slot ?? ''}|${item.id}|${item.displayName}|${item.count}|${item.buy}|${item.sell}`
            if (!seenItems.has(key)) {
                seenItems.add(key)
                catalog.push(item)
                preserved++
            }
        }
        const warn = `[SHOP-PARTIAL] Skipped ${[...skippedPaths].join(', ')}${preserved > 0 ? `; preserved ${preserved} cached item(s)` : ''}.`
        partialWarnings.push(warn)
        onProgress(warn)
    }

    const normalized = normalizeShop(catalog)
    writeJsonAtomic(dataPath('shop_catalog_clean.json'), catalog)
    writeTextAtomic(dataPath('shop_catalog_clean.csv'), toShopCsv(catalog))
    writeJsonAtomic(dataPath('shop_normalized.json'), normalized)
    writeJsonAtomic(dataPath('shop_nav_debug.json'), navDebug.map((n) => ({
        ...n,
        navs: n.navs.map((btn) =>
            btn.id === 'player_head'
                ? { ...btn, name: '<PLAYER>', lore: btn.lore.map((l) => (/balance|saldo/i.test(l) ? 'Balance: <REDACTED>' : l)) }
                : btn
        )
    })))

    const { snapshot: historySnapshot, prevSnapshot } = saveShopSnapshot(historyDir, normalized)

    onProgress(`[SHOP] Done: ${catalog.length} items saved atomically.`)
    return {
        catalog,
        normalized,
        navDebug,
        historySnapshot,
        prevSnapshot,
        sectionsDiscovered,
        safetyBlocks,
        skippedPaths: [...skippedPaths],
        partialWarnings
    }
}
