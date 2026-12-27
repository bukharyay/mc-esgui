import { stripMcFormatting } from '../mc/text.js'
import { sleep, waitForWindow, readWindowSlots } from '../mc/window.js'
import { dataPath, writeJsonAtomic } from '../storage.js'

const JOBS_NAV_EXCLUDE = new Set([
    'gray_stained_glass_pane',
    'black_stained_glass_pane',
    'white_stained_glass_pane',
    'light_gray_stained_glass_pane',
    'barrier',
    'player_head',
    'arrow'
])

function isNoiseChat(msg) {
    return /Generating audio session|Click here to open the Web Client|Proximity Voice Chat/i.test(msg)
}

export function parseJobsBrowseEntries(entries = []) {
    const jobs = []
    for (const entry of entries) {
        if (!entry || entry.id === 'player_head' || entry.id === 'arrow' || !entry.name) continue
        const lore = entry.lore || []
        const active = lore.some((l) => /already working/i.test(l))
        const actions = []
        const idx = lore.findIndex((l) => /valid actions are:/i.test(l))
        if (idx >= 0) {
            for (let i = idx + 1; i < lore.length; i++) {
                if (/left click|right click|q key/i.test(lore[i])) break
                actions.push(lore[i].trim().toLowerCase())
            }
        }
        jobs.push({
            slot: entry.slot,
            id: entry.id,
            name: entry.name,
            active,
            actions,
            lore
        })
    }
    return jobs
}

export function loadJobsFromCatalog(jobsCatalog) {
    const entries = jobsCatalog?.jobs_list || []
    return parseJobsBrowseEntries(entries).map(({ name, active, actions, lore }) => ({
        name,
        active,
        actions,
        lore
    }))
}

function parsePayoutNumber(raw) {
    if (!raw) return null
    let s = String(raw).replace(/[$\s]/g, '')
    if (!s) return null
    if (s.includes(',') && s.includes('.')) {
        s = s.replace(/,/g, '')
    } else if (s.includes(',')) {
        if (/,\d{1,2}$/.test(s) && s.indexOf(',') === s.lastIndexOf(',')) {
            s = s.replace(',', '.')
        } else {
            s = s.replace(/,/g, '')
        }
    }
    const n = Number(s)
    return Number.isFinite(n) ? n : null
}

export function parsePayoutLine(line) {
    const cleaned = String(line || '').replace(/^\d+[.)]\s*/, '').trim()
    if (/prev\s+\d+\s*\/\s*\d+\s+next/i.test(cleaned)) return null
    const m =
        cleaned.match(/^(.+?)\s*->\s*(.+)$/) ||
        cleaned.match(/^(.+?)\s*:\s*(.+)$/) ||
        cleaned.match(/^(.+?)\s*–\s*(.+)$/) ||
        cleaned.match(/^(.+?)\s+-\s+(.+)$/)
    if (!m) return null
    const target = m[1].trim()
    const rest = m[2]
    const numRe = '-?[0-9]+(?:[.,][0-9]+)*'
    const moneyM = rest.match(new RegExp(`(-?\\$?\\s*[0-9]+(?:[.,][0-9]+)*)\\s*\\$|(\\$\\s*${numRe})|(${numRe})\\s*(?:money|dollar|dollars|coin|coins)`, 'i'))
    const xpM = rest.match(new RegExp(`(${numRe})\\s*(?:xp|exp)`, 'i'))
    const pointsM = rest.match(new RegExp(`(${numRe})\\s*(?:points?|pts?)`, 'i'))
    if (!moneyM && !xpM) return null

    const money = parsePayoutNumber(moneyM?.[1] || moneyM?.[2] || moneyM?.[3])
    const xp = xpM ? parsePayoutNumber(xpM[1]) : null
    const points = pointsM ? parsePayoutNumber(pointsM[1]) : null
    if (money === null && xp === null) return null
    return {
        target,
        money,
        xp,
        points,
        raw: line
    }
}

export function detectTotalPages(lines = []) {
    for (const l of lines) {
        const m0 = l.match(/prev\s+(\d+)\s*\/\s*(\d+)\s+next/i)
        if (m0) return { cur: Number(m0[1]), total: Number(m0[2]) }
        const m = l.match(/(?:page|\()\s*(\d+)\s*(?:\/|of)\s*(\d+)/i)
        if (m) return { cur: Number(m[1]), total: Number(m[2]) }
        const m2 = l.match(/---+\s*\[\s*(\d+)\s*\/\s*(\d+)\s*\]/)
        if (m2) return { cur: Number(m2[1]), total: Number(m2[2]) }
        const m3 = l.match(/\b(\d+)\s*\/\s*(\d+)\b/)
        if (m3 && /prev|next|page/i.test(l)) return { cur: Number(m3[1]), total: Number(m3[2]) }
    }
    return null
}

export function parseJobsQuestsWindow(winSnapshot) {
    const entries = winSnapshot?.entries || []
    const quests = []

    for (const entry of entries) {
        if (!entry || !entry.name || entry.id === 'player_head' || entry.id === 'arrow') continue
        const lore = entry.lore || []
        const rawName = String(entry.name).replace(/[▏█▓▒░]+/g, '').trim()
        const completed = /!completed!|\bcompleted\b/i.test(rawName)
        const strippedName = rawName.replace(/!completed!/i, '').trim()
        const progMatch = strippedName.match(/^(.*?)\s+(\d+\s*\/\s*\d+)\s*$/)
        const title = progMatch ? progMatch[1].trim() : strippedName
        const progress = progMatch ? progMatch[2].replace(/\s+/g, '') : ''

        const job = lore[0] ? String(lore[0]).trim() : ''
        let tier = ''
        let reward = ''
        let resetIn = ''
        let skipsLeft = 0
        const objectives = []

        for (let i = 1; i < lore.length; i++) {
            const line = String(lore[i]).trim()
            if (!line) continue
            if (/^tingkat\s*:/i.test(line)) {
                tier = line.replace(/^tingkat\s*:/i, '').trim()
            } else if (/^hadiah\s*:/i.test(line)) {
                reward = line.replace(/^hadiah\s*:/i, '').trim()
            } else if (/^new quest in\s*:/i.test(line)) {
                resetIn = line.replace(/^new quest in\s*:/i, '').trim()
            } else if (/^left skips\s*:/i.test(line)) {
                const m = line.match(/(\d+)/)
                skipsLeft = m ? Number(m[1]) : 0
            } else if (/click to skip/i.test(line)) {
                continue
            } else {
                objectives.push(line)
            }
        }

        quests.push({
            slot: entry.slot,
            job,
            title,
            tier,
            reward,
            progress,
            resetIn,
            skipsLeft,
            completed,
            objectives
        })
    }

    return quests
}

export function isLikelyJobsInfoLine(line) {
    const clean = String(line || '').trim()
    if (!clean) return false
    // Filter out obvious ambient player chat lines (e.g. "<Player> ..." or "[Rank] Name: ...")
    if (/^<[^>]+>\s/.test(clean)) return false
    if (/^\[[^\]]+\]\s+[A-Za-z0-9_]+:\s/.test(clean)) return false
    if (/prev\s+\d+\s*\/\s*\d+\s+next/i.test(clean)) return true
    if (/^(break|place|kill|craft|smelt|brew|fish|enchant|repair|tame|breed|shear|milk|collect|explore|brush|tntbreak)\s*:/i.test(clean)) return true
    if (/->\s*-?\$?\s*[0-9]/.test(clean)) return true
    if (/^={3,}|^-{3,}|job\b|max level|description|earnings|points|exp/i.test(clean)) return true
    return false
}

export async function fetchJobsBrowse(bot, { jobsCmd = '/jobs' } = {}) {
    if (bot.currentWindow) {
        try { bot.closeWindow(bot.currentWindow) } catch (_) {}
        await sleep(450)
    }
    const win = await waitForWindow(bot, 7000, () => bot.chat(`${jobsCmd} browse`), { settleMs: 180 })
    const entries = readWindowSlots(win, { excludeIds: JOBS_NAV_EXCLUDE })
    try { bot.closeWindow(win) } catch (_) {}
    return {
        jobs_list: entries,
        job_details: [],
        chat_logs: []
    }
}

export async function syncJobsInfo(bot, { onProgress = () => {}, jobsCmd = '/jobs' } = {}) {
    onProgress(`[JOBS] Reading ${jobsCmd} browse...`)
    const jobsCatalog = await fetchJobsBrowse(bot, { jobsCmd })
    const jobs = loadJobsFromCatalog(jobsCatalog)
    if (jobs.length === 0) {
        throw new Error('Jobs browse returned 0 jobs; keeping existing data/ files.')
    }
    onProgress(`[JOBS] Found ${jobs.length} jobs (${jobs.filter((j) => j.active).length} active).`)

    const output = {
        collected_at: new Date().toISOString(),
        jobs: {}
    }

    let currentLines = null
    let lastMsgTime = 0
    let aborted = false
    let abortReason = ''

    const onDisconnect = () => {
        aborted = true
        abortReason = 'Disconnected during jobs sync'
    }

    const onMsg = (msg) => {
        const clean = stripMcFormatting(msg)
        if (!clean || isNoiseChat(clean)) return
        if (currentLines !== null && isLikelyJobsInfoLine(clean)) {
            currentLines.push(clean)
            lastMsgTime = Date.now()
        }
    }

    bot.on('messagestr', onMsg)
    bot.once('end', onDisconnect)
    bot.once('kicked', onDisconnect)

    async function sendAndCapture(cmd, quietMs = 800, maxWaitMs = 3000) {
        if (aborted) throw new Error(abortReason || 'Disconnected during jobs sync')
        currentLines = []
        lastMsgTime = Date.now()
        try {
            bot.chat(cmd)
        } catch (err) {
            currentLines = null
            throw err
        }
        const start = Date.now()
        while (Date.now() - start < maxWaitMs) {
            if (aborted) {
                currentLines = null
                throw new Error(abortReason || 'Disconnected during jobs sync')
            }
            await sleep(150)
            if (currentLines.length > 0 && Date.now() - lastMsgTime >= quietMs) break
        }
        const captured = currentLines.slice()
        currentLines = null
        return captured
    }

    try {
        for (const job of jobs) {
            if (aborted) throw new Error(abortReason || 'Disconnected during jobs sync')
            onProgress(`[JOBS] Fetching ${job.name} (${job.actions.join(', ')})`)
            const overview = await sendAndCapture(`${jobsCmd} info ${job.name}`)
            const jobRecord = {
                active: job.active,
                valid_actions: job.actions,
                overview_lines: overview,
                actions: {}
            }

            for (const action of job.actions) {
                await sleep(850)
                if (aborted) throw new Error(abortReason || 'Disconnected during jobs sync')
                const allLines = []
                const payouts = []

                const firstPage = await sendAndCapture(`${jobsCmd} info ${job.name} ${action}`)
                allLines.push(...firstPage)

                const pageInfo = detectTotalPages(firstPage)
                const totalPages = pageInfo ? Math.min(pageInfo.total, 40) : 1

                let prevPage = firstPage
                for (let p = 2; p <= totalPages; p++) {
                    await sleep(750)
                    const nextPage = await sendAndCapture(`${jobsCmd} info ${job.name} ${action} ${p}`, 650, 2500)
                    if (!nextPage.length || nextPage.every((l) => firstPage.includes(l)) || nextPage.every((l) => prevPage.includes(l))) break
                    allLines.push(...nextPage)
                    prevPage = nextPage
                }

                for (const l of allLines) {
                    const parsed = parsePayoutLine(l)
                    if (parsed) payouts.push(parsed)
                }

                jobRecord.actions[action] = {
                    total_pages: totalPages,
                    lines: allLines,
                    payouts
                }
            }

            output.jobs[job.name] = jobRecord
        }
    } finally {
        bot.removeListener('messagestr', onMsg)
        bot.removeListener('end', onDisconnect)
        bot.removeListener('kicked', onDisconnect)
    }

    if (Object.keys(output.jobs).length === 0) {
        throw new Error('Jobs info sync returned 0 jobs; keeping existing data/ files.')
    }

    writeJsonAtomic(dataPath('jobs_catalog.json'), jobsCatalog)
    writeJsonAtomic(dataPath('jobs_info_logs.json'), output)
    onProgress(`[JOBS] Done: ${Object.keys(output.jobs).length} jobs saved atomically.`)
    return { jobsCatalog, jobsInfo: output }
}

export function parseJobsStatsLines(lines = []) {
    const stats = {}
    for (const raw of lines) {
        const clean = String(raw || '').replace(/[\u258f\u2588\u2593\u2592\u2591]+/g, '').trim()
        const m = clean.match(/Level\s+(\d+)\s+for\s+([A-Za-z0-9_ -]+?)\s*:\s*([0-9.,]+)\s*\/\s*([0-9.,]+)\s*xp/i)
        if (!m) continue
        const job = m[2].trim()
        stats[job] = {
            level: Number(m[1]),
            xp: Number(m[3].replace(/,/g, '')),
            maxXp: Number(m[4].replace(/,/g, ''))
        }
    }
    return stats
}

export function parseJobsLimitLines(lines = []) {
    const cleaned = lines.map((l) => String(l || '').trim()).filter(Boolean)
    if (cleaned.length === 0) {
        return { enabled: false, message: '', lines: [] }
    }
    const disabled = cleaned.some((l) => /limit is not enabled|no limit/i.test(l))
    return {
        enabled: !disabled,
        message: cleaned[0],
        lines: cleaned
    }
}

export function parseJobsPointsLines(lines = []) {
    let current = null
    let total = null
    for (const raw of lines) {
        const clean = String(raw || '').trim()
        const curM = clean.match(/current\s+point\s+amount\s*:\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i)
        if (curM) {
            current = Number(curM[1].replace(/,/g, ''))
            continue
        }
        const totM = clean.match(/total\s+amount\s+of\s+collected\s+points.*?:\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i)
        if (totM) {
            total = Number(totM[1].replace(/,/g, ''))
        }
    }
    return { current, total }
}

const BONUS_ROW_KEYS = [
    [/^\*?\s*perm\s+bonus\s*:/i, 'perm'],
    [/^\*?\s*item\s+bonus\s*:/i, 'item'],
    [/^\*?\s*global\s+bonus\s*:/i, 'global'],
    [/^\*?\s*area\s+bonus\s*:/i, 'area'],
    [/^\*?\s*spawner\s+bonus\s*:/i, 'spawner'],
    [/^\*?\s*petpay\s+bonus\s*:/i, 'petPay'],
    [/^\*?\s*final\s+bonus\s*:/i, 'final']
]

export function parseJobsBonusLines(lines = []) {
    const out = {}
    let found = 0
    for (const raw of lines) {
        const clean = String(raw || '').trim()
        for (const [re, key] of BONUS_ROW_KEYS) {
            if (!re.test(clean)) continue
            const nums = [...clean.matchAll(/(-?[0-9]+(?:\.[0-9]+)?)\s*%/g)].map((m) => Number(m[1]))
            if (nums.length >= 3) {
                out[key] = { money: nums[0], points: nums[1], exp: nums[2] }
                found++
            }
            break
        }
    }
    return found > 0 ? out : null
}

export async function fetchJobsExtras(bot, { jobsCmd = '/jobs', jobNames = [], onProgress = () => {} } = {}) {
    let bucket = null
    let lastMsgTime = 0
    let aborted = false

    const onDisconnect = () => { aborted = true }
    const onMsg = (msg) => {
        const clean = stripMcFormatting(msg)
        if (!clean || isNoiseChat(clean)) return
        if (bucket !== null) {
            if (/^<[^>]+>\s/.test(clean) || /^\[[^\]]+\]\s+[A-Za-z0-9_]+:\s/.test(clean)) return
            bucket.push(clean)
            lastMsgTime = Date.now()
        }
    }

    bot.on('messagestr', onMsg)
    bot.once('end', onDisconnect)
    bot.once('kicked', onDisconnect)

    async function capture(cmd, quietMs = 650, maxWaitMs = 2200) {
        if (aborted) throw new Error('Disconnected during jobs extras fetch')
        bucket = []
        lastMsgTime = Date.now()
        try {
            bot.chat(cmd)
        } catch (err) {
            bucket = null
            throw err
        }
        const start = Date.now()
        while (Date.now() - start < maxWaitMs) {
            if (aborted) {
                bucket = null
                throw new Error('Disconnected during jobs extras fetch')
            }
            await sleep(120)
            if (bucket.length > 0 && Date.now() - lastMsgTime >= quietMs) break
        }
        const out = bucket.slice()
        bucket = null
        return out
    }

    try {
        onProgress(`[JOBS] Reading ${jobsCmd} points...`)
        const pointsLines = await capture(`${jobsCmd} points`)
        const points = parseJobsPointsLines(pointsLines)

        const bonuses = {}
        const activeList = Array.isArray(jobNames) ? jobNames.filter(Boolean) : []
        for (const jobName of activeList) {
            await sleep(450)
            onProgress(`[JOBS] Reading ${jobsCmd} bonus ${jobName}...`)
            const bonusLines = await capture(`${jobsCmd} bonus ${jobName}`)
            const parsed = parseJobsBonusLines(bonusLines)
            if (parsed) bonuses[jobName] = parsed
        }
        return { points, bonuses }
    } finally {
        bot.removeListener('messagestr', onMsg)
        bot.removeListener('end', onDisconnect)
        bot.removeListener('kicked', onDisconnect)
    }
}

export async function fetchJobsStats(bot, { onProgress = () => {}, jobsCmd = '/jobs', includeExtras = true, filePath = dataPath('jobs_stats_dump.json') } = {}) {
    let bucket = null
    let lastMsgTime = 0
    let aborted = false

    const onDisconnect = () => { aborted = true }
    const onMsg = (msg) => {
        const clean = stripMcFormatting(msg)
        if (!clean || isNoiseChat(clean)) return
        if (bucket !== null) {
            if (/^<[^>]+>\s/.test(clean) || /^\[[^\]]+\]\s+[A-Za-z0-9_]+:\s/.test(clean)) return
            bucket.push(clean)
            lastMsgTime = Date.now()
        }
    }

    bot.on('messagestr', onMsg)
    bot.once('end', onDisconnect)
    bot.once('kicked', onDisconnect)

    async function capture(cmd, quietMs = 700, maxWaitMs = 2400) {
        if (aborted) throw new Error('Disconnected during jobs stats fetch')
        bucket = []
        lastMsgTime = Date.now()
        try {
            bot.chat(cmd)
        } catch (err) {
            bucket = null
            throw err
        }
        const start = Date.now()
        while (Date.now() - start < maxWaitMs) {
            if (aborted) {
                bucket = null
                throw new Error('Disconnected during jobs stats fetch')
            }
            await sleep(120)
            if (bucket.length > 0 && Date.now() - lastMsgTime >= quietMs) break
        }
        const out = bucket.slice()
        bucket = null
        return out
    }

    let payload
    try {
        onProgress(`[JOBS] Reading ${jobsCmd} stats & ${jobsCmd} limit...`)
        const statsLines = await capture(`${jobsCmd} stats`)
        await sleep(500)
        const limitLines = await capture(`${jobsCmd} limit`)
        const stats = parseJobsStatsLines(statsLines)
        const limit = parseJobsLimitLines(limitLines)
        payload = {
            captured_at: new Date().toISOString(),
            stats,
            limit
        }
    } finally {
        bot.removeListener('messagestr', onMsg)
        bot.removeListener('end', onDisconnect)
        bot.removeListener('kicked', onDisconnect)
    }

    if (includeExtras) {
        try {
            const extras = await fetchJobsExtras(bot, {
                jobsCmd,
                jobNames: Object.keys(payload.stats),
                onProgress
            })
            payload.points = extras.points
            payload.bonuses = extras.bonuses
        } catch (_) {
            // Extras are best-effort so core stats remain intact
        }
    }

    if (Object.keys(payload.stats).length === 0) {
        throw new Error('Jobs stats sync returned 0 entries; existing dump preserved.')
    }
    writeJsonAtomic(filePath, payload)
    onProgress(`[JOBS] Stats loaded: ${Object.keys(payload.stats).length} active jobs.`)
    return payload
}

export async function fetchJobsQuests(bot, { jobsCmd = '/jobs', filePath = dataPath('jobs_quests_dump.json') } = {}) {
    if (bot.currentWindow) {
        try { bot.closeWindow(bot.currentWindow) } catch (_) {}
        await sleep(450)
    }
    const win = await waitForWindow(bot, 7000, () => bot.chat(`${jobsCmd} quests`), { settleMs: 180 })
    if (!win) {
        throw new Error('Jobs quests sync returned 0 entries; existing dump preserved.')
    }
    const entries = readWindowSlots(win, { excludeIds: JOBS_NAV_EXCLUDE })
    const snapshot = {
        title: '<PLAYER>',
        size: win.inventoryStart,
        entries
    }
    try { bot.closeWindow(win) } catch (_) {}

    const raw = { captured_at: new Date().toISOString(), chat: [], windows: [snapshot] }
    const quests = parseJobsQuestsWindow(snapshot)
    if (quests.length === 0) {
        throw new Error('Jobs quests sync returned 0 entries; existing dump preserved.')
    }
    writeJsonAtomic(filePath, raw)
    return { raw, quests }
}
