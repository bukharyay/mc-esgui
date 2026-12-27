import { readJsonSafe, writeJsonAtomic } from '../fsUtil.js'
import { dataPath } from '../storage.js'
import { parseCompactNumber } from '../utils/number.js'
import { extractCompoundText, stripMcFormatting } from '../mc/text.js'
import { sleep } from '../mc/window.js'

function cleanText(val) {
    if (val == null) return ''
    if (typeof val === 'string') return stripMcFormatting(val)
    return stripMcFormatting(extractCompoundText(val).join(''))
}

export function parseBaltopLines(lines = []) {
    let serverTotal = null
    let page = null
    let totalPages = null
    const entries = []

    for (const raw of lines || []) {
        const clean = stripMcFormatting(raw)
        if (!clean) continue

        const pageM = clean.match(/page\s+(\d+)\s*\/\s*(\d+)/i)
        if (pageM) {
            page = Number(pageM[1])
            totalPages = Number(pageM[2])
            continue
        }

        const totalM = clean.match(/server\s+total\s*:\s*\$\s*([0-9][0-9,]*(?:\.[0-9]+)?(?:\s*[kmb](?![A-Za-z0-9_]))?)/i)
        if (totalM) {
            serverTotal = parseCompactNumber(totalM[1])
            continue
        }

        const rowM = clean.match(/^(\d+)\.\s*([^,:$]+?)\s*[,:-]\s*\$\s*([0-9][0-9,]*(?:\.[0-9]+)?(?:\s*[kmb](?![A-Za-z0-9_]))?)\s*$/i)
        if (rowM) {
            const balance = parseCompactNumber(rowM[3])
            if (balance != null) {
                entries.push({
                    rank: Number(rowM[1]),
                    player: rowM[2].trim(),
                    balance
                })
            }
        }
    }

    return { serverTotal, page, totalPages, entries }
}

export async function fetchBaltop(bot, {
    cmd = '/baltop',
    onProgress = () => {},
    filePath = dataPath('baltop_dump.json'),
    maxPages = 20,
    quietMs = 600,
    maxWaitMs = 2500,
    delayMs = 450
} = {}) {
    let bucket = null
    let lastMsgTime = 0
    let aborted = false

    const onDisconnect = () => { aborted = true }
    const onMsg = (msg) => {
        const clean = stripMcFormatting(msg)
        if (!clean || bucket === null) return
        if (/^<[^>]+>\s/.test(clean) || /^\[[^\]]+\]\s+[A-Za-z0-9_]+:\s/.test(clean)) return
        bucket.push(clean)
        lastMsgTime = Date.now()
    }

    bot.on('messagestr', onMsg)
    bot.once('end', onDisconnect)
    bot.once('kicked', onDisconnect)

    async function capture(chatCmd) {
        if (aborted) throw new Error('Disconnected during baltop fetch')
        bucket = []
        lastMsgTime = Date.now()
        bot.chat(chatCmd)
        const start = Date.now()
        while (Date.now() - start < maxWaitMs) {
            if (aborted) {
                bucket = null
                throw new Error('Disconnected during baltop fetch')
            }
            await sleep(50)
            if (bucket.length > 0 && Date.now() - lastMsgTime >= quietMs) break
        }
        const out = bucket.slice()
        bucket = null
        return out
    }

    const byRank = new Map()
    let serverTotal = null
    let totalPages = 1

    try {
        for (let page = 1; page <= Math.min(maxPages, totalPages); page++) {
            onProgress(`[BALTOP] Reading ${cmd} ${page}...`)
            const lines = await capture(`${cmd} ${page}`)
            const parsed = parseBaltopLines(lines)
            if (parsed.serverTotal != null) serverTotal = parsed.serverTotal
            if (parsed.totalPages != null) totalPages = Math.min(maxPages, parsed.totalPages)
            if (parsed.entries.length === 0) break
            let added = 0
            for (const row of parsed.entries) {
                if (!byRank.has(row.rank)) {
                    byRank.set(row.rank, row)
                    added++
                }
            }
            if (added === 0 && page > 1) break
            if (page < totalPages) await sleep(delayMs)
        }
    } finally {
        bot.removeListener('messagestr', onMsg)
        bot.removeListener('end', onDisconnect)
        bot.removeListener('kicked', onDisconnect)
    }

    const entries = [...byRank.values()].sort((a, b) => a.rank - b.rank)
    if (entries.length === 0) {
        throw new Error('Baltop returned 0 entries; keeping existing data/ file.')
    }

    const payload = {
        captured_at: new Date().toISOString(),
        serverTotal,
        entries
    }
    writeJsonAtomic(filePath, payload)
    onProgress(`[BALTOP] Done: ${entries.length} players saved.`)
    return payload
}

export function parseScoreboardToplist(sidebar) {
    if (!sidebar || typeof sidebar !== 'object') {
        return { title: '', entries: [] }
    }
    const title = cleanText(sidebar.title || sidebar.displayName || '')
    const rawItems = Array.isArray(sidebar.items)
        ? sidebar.items
        : sidebar.itemsMap && typeof sidebar.itemsMap === 'object'
            ? Object.values(sidebar.itemsMap)
            : []

    const entries = []
    for (const item of rawItems) {
        if (!item) continue
        const raw = cleanText(item.displayName || item.name || '')
        const rawVal = item.value != null && item.value !== '' ? Number(item.value) : NaN
        const rawScore = item.score != null && item.score !== '' ? Number(item.score) : NaN
        const scoreVal = Number.isFinite(rawVal)
            ? rawVal
            : Number.isFinite(rawScore)
                ? rawScore
                : null
        if (!raw) continue

        // Skip obvious divider lines
        if (/^[-=*_\s]+$/.test(raw)) continue

        let rank = null
        let name = raw
        const rankM = raw.match(/^(?:#)?(\d+)[.)]\s*(.+)$/)
        if (rankM) {
            rank = Number(rankM[1])
            name = rankM[2].trim()
        }
        // Strip trailing level/score annotation like " - Lv 42", ": 42", or "(15)"
        const cleanedName = name
            .replace(/\s*\(\d[\d.,]*\)\s*$/, '')
            .replace(/\s*(?:[-–:|]\s*(?:lv\.?|lvl\.?|level)?\s*\d[\d.,]*)$/i, '')
            .trim() || name

        entries.push({
            rank,
            name: cleanedName,
            score: scoreVal,
            raw
        })
    }

    entries.sort((a, b) => {
        if (a.rank != null && b.rank != null) return a.rank - b.rank
        if (a.score != null && b.score != null) return b.score - a.score
        return a.raw.localeCompare(b.raw)
    })

    return {
        title,
        entries: entries.map((e, idx) => ({
            ...e,
            rank: e.rank ?? idx + 1
        }))
    }
}

export function normalizeJobsToplistStore(raw) {
    const empty = { captured_at: null, job: 'global', title: '', entries: [], byJob: {} }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty

    const byJob = {}
    if (raw.byJob && typeof raw.byJob === 'object' && !Array.isArray(raw.byJob)) {
        for (const [key, val] of Object.entries(raw.byJob)) {
            if (!val || typeof val !== 'object') continue
            const k = String(key || '').trim().toLowerCase()
            if (!k) continue
            byJob[k] = {
                captured_at: val.captured_at || null,
                job: k,
                title: String(val.title || ''),
                entries: Array.isArray(val.entries) ? val.entries : []
            }
        }
    }

    const topJob = String(raw.job || 'global').trim().toLowerCase() || 'global'
    const topEntries = Array.isArray(raw.entries) ? raw.entries : []
    if (topEntries.length > 0 && !byJob[topJob]) {
        byJob[topJob] = {
            captured_at: raw.captured_at || null,
            job: topJob,
            title: String(raw.title || ''),
            entries: topEntries
        }
    }

    return {
        captured_at: raw.captured_at || null,
        job: topJob,
        title: String(raw.title || ''),
        entries: topEntries,
        byJob
    }
}

function scoreboardFingerprint(sb) {
    if (!sb || typeof sb !== 'object') return ''
    const parsed = parseScoreboardToplist(sb)
    return `${parsed.title}|${parsed.entries.map((e) => `${e.rank}:${e.name}:${e.score}`).join(',')}`
}

export async function fetchJobsToplist(bot, {
    jobsCmd = '/jobs',
    job = null,
    onProgress = () => {},
    filePath = dataPath('jobs_toplist_dump.json'),
    timeoutMs = 5000,
    debounceMs = 250,
    persist = true
} = {}) {
    const cleanJob = String(job || '').trim().toLowerCase()
    const jobKey = cleanJob || 'global'
    const cmd = cleanJob ? `${jobsCmd} top ${cleanJob}` : `${jobsCmd} gtop`
    onProgress(`[JTOP] Reading ${cmd}...`)
    const beforeFp = scoreboardFingerprint(bot.scoreboard?.sidebar)

    let disconnected = false
    const sidebar = await new Promise((resolve) => {
        let settled = false
        let overallTimer = null
        let debounceTimer = null

        const finish = (sb) => {
            if (settled) return
            settled = true
            if (overallTimer) clearTimeout(overallTimer)
            if (debounceTimer) clearTimeout(debounceTimer)
            bot.removeListener('scoreboardCreated', onSbChange)
            bot.removeListener('scoreUpdated', onSbChange)
            bot.removeListener('scoreboardTitleChanged', onSbChange)
            bot.removeListener('end', onDisconnect)
            bot.removeListener('kicked', onDisconnect)
            resolve(sb)
        }

        const onDisconnect = () => {
            disconnected = true
            finish(null)
        }

        const scheduleCheck = () => {
            if (debounceTimer) clearTimeout(debounceTimer)
            debounceTimer = setTimeout(() => {
                const cur = bot.scoreboard?.sidebar || null
                const curFp = scoreboardFingerprint(cur)
                if (cur && curFp && curFp !== beforeFp) {
                    const parsed = parseScoreboardToplist(cur)
                    if (parsed.entries.length > 0) {
                        finish(cur)
                    }
                }
            }, debounceMs)
        }

        const onSbChange = () => {
            scheduleCheck()
        }

        bot.on('scoreboardCreated', onSbChange)
        bot.on('scoreUpdated', onSbChange)
        bot.on('scoreboardTitleChanged', onSbChange)
        bot.once('end', onDisconnect)
        bot.once('kicked', onDisconnect)
        overallTimer = setTimeout(() => {
            const cur = bot.scoreboard?.sidebar || null
            const curFp = scoreboardFingerprint(cur)
            finish(cur && curFp && curFp !== beforeFp ? cur : null)
        }, timeoutMs)

        try {
            bot.chat(cmd)
        } catch (_) {
            finish(null)
        }
    })

    if (disconnected) {
        throw new Error('Bot disconnected while reading jobs toplist.')
    }
    if (!sidebar) {
        throw new Error('Jobs toplist scoreboard did not update; keeping existing data/ file.')
    }

    const parsed = parseScoreboardToplist(sidebar)
    if (parsed.entries.length === 0) {
        throw new Error('Jobs toplist scoreboard returned 0 entries; keeping existing data/ file.')
    }

    const nowIso = new Date().toISOString()
    const entry = {
        captured_at: nowIso,
        job: jobKey,
        title: parsed.title,
        entries: parsed.entries
    }
    const existing = normalizeJobsToplistStore(readJsonSafe(filePath, {}))
    const byJob = { ...existing.byJob, [jobKey]: entry }
    const payload = { ...entry, byJob }
    if (persist) {
        writeJsonAtomic(filePath, payload)
    }
    onProgress(`[JTOP] Done (${jobKey}): ${parsed.entries.length} entries saved.`)
    return payload
}

export async function fetchAllJobsToplists(bot, {
    jobsCmd = '/jobs',
    jobNames = [],
    onProgress = () => {},
    filePath = dataPath('jobs_toplist_dump.json'),
    timeoutMs = 5000,
    debounceMs = 250,
    delayMs = 550
} = {}) {
    const targets = ['']
    const seen = new Set(['global'])
    for (const rawName of Array.isArray(jobNames) ? jobNames : []) {
        const clean = String(rawName || '').trim().toLowerCase()
        if (!clean || seen.has(clean)) continue
        seen.add(clean)
        targets.push(clean)
    }

    const existing = normalizeJobsToplistStore(readJsonSafe(filePath, {}))
    const byJob = { ...existing.byJob }
    let latest = null
    let updatedCount = 0

    for (let i = 0; i < targets.length; i++) {
        const target = targets[i]
        const label = target || 'global'
        try {
            const res = await fetchJobsToplist(bot, {
                jobsCmd,
                job: target || null,
                onProgress,
                filePath,
                timeoutMs,
                debounceMs,
                persist: false
            })
            const entry = {
                captured_at: res.captured_at,
                job: res.job,
                title: res.title,
                entries: res.entries
            }
            byJob[res.job] = entry
            if (!latest || res.job === 'global') latest = entry
            updatedCount++
        } catch (err) {
            onProgress(`[JTOP-SKIP] ${label}: ${err?.message || String(err)}`)
        }
        if (i < targets.length - 1 && delayMs > 0) {
            await sleep(delayMs)
        }
    }

    if (updatedCount === 0) {
        throw new Error('Jobs toplist batch returned 0 updated lists; keeping existing data/ file.')
    }

    const top = byJob.global || latest
    const payload = {
        captured_at: new Date().toISOString(),
        job: top?.job || 'global',
        title: top?.title || '',
        entries: top?.entries || [],
        byJob
    }
    writeJsonAtomic(filePath, payload)
    onProgress(`[JTOP] Batch done: ${updatedCount}/${targets.length} toplists saved.`)
    return payload
}
