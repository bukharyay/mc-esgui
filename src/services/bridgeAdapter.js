import { formatEnchantEntry } from './bridge.js'
import { summarizeRiwayat } from './riwayat.js'

function toFiniteNumber(val, fallback = null) {
    if (val == null || val === '') return fallback
    const n = Number(val)
    return Number.isFinite(n) ? n : fallback
}

function round2(val) {
    return Number((Number(val) || 0).toFixed(2))
}

function round4(val) {
    return Number((Number(val) || 0).toFixed(4))
}

export function normalizeBridgeTargetId(rawTarget) {
    const cleaned = String(rawTarget || '')
        .trim()
        .toLowerCase()
        .replace(/^minecraft:/, '')
        .replace(/-\d+$/, '')
        .replace(/[\s-]+/g, '_')
    return cleaned.replace(/[^a-z0-9_]/g, '')
}

export function normalizeBridgeShop(payload = {}) {
    const capturedAt = typeof payload?.capturedAt === 'string' ? payload.capturedAt : null
    const shopSections = {}
    for (const sec of Array.isArray(payload?.sections) ? payload.sections : []) {
        if (!sec || !sec.key) continue
        const key = String(sec.key).trim().toLowerCase()
        const iconId = normalizeBridgeTargetId(sec.iconId || '')
        if (key && iconId) shopSections[key] = iconId
    }

    const shopNormalized = []
    let slotIdx = 0
    for (const raw of Array.isArray(payload?.items) ? payload.items : []) {
        if (!raw || !raw.id) continue
        const id = normalizeBridgeTargetId(raw.id)
        if (!id) continue
        const count = Math.max(1, Math.floor(toFiniteNumber(raw.count, 1)))
        const buyUnit = raw.buyable !== false ? toFiniteNumber(raw.buyUnit ?? raw.buy_unit, null) : null
        const sellUnit = raw.sellable !== false ? toFiniteNumber(raw.sellUnit ?? raw.sell_unit, null) : null
        const buyable = Boolean(raw.buyable !== false && buyUnit != null && buyUnit >= 0)
        const sellable = Boolean(raw.sellable !== false && sellUnit != null && sellUnit >= 0)
        const buyTotal = buyable ? (toFiniteNumber(raw.buyTotal ?? raw.buy_total, round2(buyUnit * count))) : null
        const sellTotal = sellable ? (toFiniteNumber(raw.sellTotal ?? raw.sell_total, round2(sellUnit * count))) : null
        const ratio = buyable && sellable && buyUnit > 0 ? round4(sellUnit / buyUnit) : null
        const enchants = Array.isArray(raw.enchants) ? raw.enchants.map(formatEnchantEntry).filter(Boolean) : []

        shopNormalized.push({
            path: String(raw.path || '').trim(),
            page: 1,
            slot: slotIdx++,
            id,
            displayName: String(raw.displayName || id),
            count,
            buyable,
            sellable,
            buy_total: buyTotal,
            sell_total: sellTotal,
            buy_unit: buyable ? buyUnit : null,
            sell_unit: sellable ? sellUnit : null,
            sell_to_buy_ratio: ratio,
            enchants
        })
    }

    return { shopNormalized, shopSections, capturedAt }
}

export function normalizeBridgeJobs(payload = {}) {
    const capturedAt = typeof payload?.capturedAt === 'string' ? payload.capturedAt : null
    const jobsList = []
    const jobsMap = {}
    let slotIdx = 0

    for (const rawJob of Array.isArray(payload?.jobs) ? payload.jobs : []) {
        if (!rawJob || !rawJob.name) continue
        const name = String(rawJob.name).trim()
        const iconId = normalizeBridgeTargetId(rawJob.iconId || rawJob.id || '') || 'iron_pickaxe'
        const maxLevel = Math.max(1, Math.floor(toFiniteNumber(rawJob.maxLevel, 200)))
        const workers = Math.max(0, Math.floor(toFiniteNumber(rawJob.workers, 0)))
        const desc = String(rawJob.description || '').trim()
        const rawActions = rawJob.actions && typeof rawJob.actions === 'object' ? rawJob.actions : {}
        const actionNames = Object.keys(rawActions)

        const lore = [
            `Max level: ${maxLevel}`,
            `Workers: ${workers}`,
            ...(desc ? [desc] : []),
            ...(actionNames.length > 0 ? ['Valid actions are:', ...actionNames.map((a) => a[0].toUpperCase() + a.slice(1))] : [])
        ]

        jobsList.push({
            slot: slotIdx++,
            id: iconId,
            name,
            count: 1,
            lore
        })

        const actionsOut = {}
        for (const [actKey, actList] of Object.entries(rawActions)) {
            if (!Array.isArray(actList)) continue
            const normAct = String(actKey || '').trim().toLowerCase()
            const payouts = []
            for (const entry of actList) {
                if (!entry) continue
                const targetId = normalizeBridgeTargetId(entry.target || entry.label || '')
                const label = String(entry.label || entry.target || '').trim()
                if (!label) continue
                payouts.push({
                    target: label,
                    id: targetId || null,
                    money: toFiniteNumber(entry.money, 0),
                    points: toFiniteNumber(entry.points, 0),
                    xp: toFiniteNumber(entry.xp, 0),
                    raw: `${label} -> ${toFiniteNumber(entry.money, 0)}$`
                })
            }
            actionsOut[normAct] = { payouts }
        }

        jobsMap[name] = {
            active: false,
            actions: actionsOut
        }
    }

    return {
        capturedAt,
        jobsCatalog: { jobs_list: jobsList, job_details: [], chat_logs: [] },
        jobsInfo: { collected_at: capturedAt, jobs: jobsMap }
    }
}

export function normalizeBridgeServerQuests(payload = {}) {
    const capturedAt = typeof payload?.capturedAt === 'string' ? payload.capturedAt : null
    const categories = []
    const quests = []
    let slotIdx = 0

    for (const cat of Array.isArray(payload?.categories) ? payload.categories : []) {
        if (!cat) continue
        const catName = String(cat.name || cat.key || '').trim()
        const catKey = String(cat.key || catName).trim().toLowerCase()
        if (!catName) continue
        const catQuests = Array.isArray(cat.quests) ? cat.quests : []
        if (catKey === 'categories' && catQuests.length === 0) continue
        categories.push({
            slot: slotIdx++,
            id: normalizeBridgeTargetId(cat.iconId || '') || 'book',
            name: catName,
            key: catKey,
            description: ''
        })
        let qSlot = 0
        for (const q of catQuests) {
            if (!q || !q.name) continue
            quests.push({
                slot: qSlot++,
                id: String(q.id || ''),
                category: catName,
                name: String(q.name).trim(),
                locked: Boolean(q.locked),
                reward: String(q.reward || ''),
                reward_num: toFiniteNumber(q.rewardNum ?? q.reward_num, null),
                requirement: String(q.requirement || ''),
                description: String(q.description || '')
            })
        }
    }

    return { captured_at: capturedAt, categories, quests, unparsedCount: 0 }
}

export function normalizeBridgeLeaderboard(payload = {}) {
    const capturedAt = typeof payload?.capturedAt === 'string' ? payload.capturedAt : null
    const rawBal = payload?.baltop && typeof payload.baltop === 'object' ? payload.baltop : {}
    const baltop = {
        captured_at: capturedAt,
        serverTotal: toFiniteNumber(rawBal.serverTotal, null),
        entries: (Array.isArray(rawBal.entries) ? rawBal.entries : [])
            .filter((e) => e && e.player)
            .map((e, i) => ({
                rank: Math.max(1, Math.floor(toFiniteNumber(e.rank, i + 1))),
                player: String(e.player),
                balance: toFiniteNumber(e.balance, 0)
            }))
    }

    const rawJobs = payload?.jobsTop && typeof payload.jobsTop === 'object' ? payload.jobsTop : {}
    const mapJobEntries = (arr) => (Array.isArray(arr) ? arr : [])
        .filter((e) => e && e.player)
        .map((e, i) => ({
            rank: Math.max(1, Math.floor(toFiniteNumber(e.rank, i + 1))),
            player: String(e.player),
            level: Math.max(0, Math.floor(toFiniteNumber(e.level, 0))),
            xp: toFiniteNumber(e.xp, 0)
        }))
    const byJob = {}
    for (const [k, v] of Object.entries(rawJobs.byJob && typeof rawJobs.byJob === 'object' ? rawJobs.byJob : {})) {
        const key = String(k).trim().toLowerCase()
        if (!key) continue
        byJob[key] = {
            captured_at: capturedAt,
            job: key,
            title: '',
            entries: mapJobEntries(v)
        }
    }
    const globalEntries = mapJobEntries(rawJobs.global)
    if (globalEntries.length > 0 && !byJob.global) {
        byJob.global = {
            captured_at: capturedAt,
            job: 'global',
            title: '',
            entries: globalEntries
        }
    }

    return {
        baltop,
        jobsToplist: {
            captured_at: capturedAt,
            job: 'global',
            title: '',
            entries: globalEntries,
            byJob
        }
    }
}

export function normalizeBridgePlayerJobs(payload = {}) {
    const capturedAt = typeof payload?.capturedAt === 'string' ? payload.capturedAt : null
    const stats = {}
    for (const j of Array.isArray(payload?.jobs) ? payload.jobs : []) {
        if (!j || !j.name) continue
        const name = String(j.name).trim()
        const xpReq = toFiniteNumber(j.xpRequired, 0)
        stats[name] = {
            name,
            iconId: normalizeBridgeTargetId(j.iconId || '') || 'iron_pickaxe',
            level: Math.max(0, Math.floor(toFiniteNumber(j.level, 0))),
            maxLevel: Math.max(1, Math.floor(toFiniteNumber(j.maxLevel, 200))),
            xp: toFiniteNumber(j.xp, 0),
            maxXp: xpReq,
            xpRequired: xpReq
        }
    }
    const maxJobs = toFiniteNumber(payload?.maxJobs, null)
    const pts = toFiniteNumber(payload?.points, null)
    const bonusPct = toFiniteNumber(payload?.bonusPct, 0)
    return {
        captured_at: capturedAt,
        stats,
        limit: maxJobs != null ? { enabled: true, message: `Max jobs: ${maxJobs}` } : null,
        points: pts != null ? { current: pts, total: pts } : null,
        bonuses: bonusPct ? { global: { money: bonusPct } } : {}
    }
}

export function normalizeBridgePlayerQuests(payload = {}) {
    const capturedAt = typeof payload?.capturedAt === 'string' ? payload.capturedAt : null
    const quests = []
    for (const q of Array.isArray(payload?.quests) ? payload.quests : []) {
        if (!q || !q.name) continue
        const title = String(q.name).trim()
        const objectives = []
        let totalCur = 0
        let totalReq = 0
        for (const o of Array.isArray(q.objectives) ? q.objectives : []) {
            if (!o || (!o.label && !o.target)) continue
            const action = String(o.action || 'action').trim().toLowerCase()
            const target = normalizeBridgeTargetId(o.target || o.label || '')
            const cur = Math.max(0, Math.floor(toFiniteNumber(o.current, 0)))
            const req = Math.max(1, Math.floor(toFiniteNumber(o.required, 1)))
            totalCur += cur
            totalReq += req
            if (target) {
                objectives.push(`${action} ${target} ${cur}/${req}`)
            }
        }
        const resetAt = typeof q.resetAt === 'string' ? q.resetAt : null
        let resetIn = ''
        if (resetAt) {
            const msLeft = Date.parse(resetAt) - Date.now()
            if (Number.isFinite(msLeft) && msLeft > 0) {
                const hrs = Math.floor(msLeft / 3_600_000)
                const mins = Math.floor((msLeft % 3_600_000) / 60_000)
                resetIn = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`
            }
        }
        quests.push({
            job: String(q.job || '').trim(),
            name: title,
            title,
            completed: Boolean(q.completed),
            progress: totalReq > 0 ? `${totalCur}/${totalReq}` : (q.completed ? 'Selesai' : ''),
            reward: String(q.reward || ''),
            rewardMoney: toFiniteNumber(q.rewardMoney, 0),
            rewardPoints: toFiniteNumber(q.rewardPoints, 0),
            resetAt,
            resetIn,
            objectives
        })
    }
    return {
        quests,
        raw: {
            captured_at: capturedAt,
            chat: [],
            windows: []
        }
    }
}

export function normalizeBridgePlayerRiwayat(payload = {}) {
    const capturedAt = new Date().toISOString()
    const items = []
    for (const e of Array.isArray(payload?.entries) ? payload.entries : []) {
        if (!e) continue
        const type = ['buy', 'sell', 'transfer_in', 'transfer_out'].includes(e.type) ? e.type : 'buy'
        const amount = round2(toFiniteNumber(e.amount, 0))
        const absAmount = round2(Math.abs(amount))
        const tsStr = typeof e.timestamp === 'string' ? e.timestamp : ''
        const dayKey = /^\d{4}-\d{2}-\d{2}/.test(tsStr) ? tsStr.slice(0, 10) : ''
        const timeMatch = tsStr.match(/T(\d{2}:\d{2})/)
        const time = timeMatch ? timeMatch[1] : ''
        const dateLabel = dayKey ? `${dayKey.slice(8, 10)}/${dayKey.slice(5, 7)}${time ? ` ${time}` : ''}` : ''

        items.push({
            key: String(e.id || `${type}|${e.qty ?? 1}|${e.item || ''}|${amount}|${tsStr}`),
            slot: null,
            id: e.itemId ? normalizeBridgeTargetId(e.itemId) : (type.startsWith('transfer') ? 'emerald' : ''),
            type,
            qty: Math.max(1, Math.floor(toFiniteNumber(e.qty, 1))),
            item: String(e.item || ''),
            ...(e.counterparty ? { counterparty: String(e.counterparty) } : {}),
            mixed: Boolean(e.mixed),
            amount,
            absAmount,
            dayKey,
            time,
            dateLabel,
            lore: []
        })
    }
    return {
        captured_at: capturedAt,
        items,
        summary: summarizeRiwayat(items),
        unparsedCount: 0,
        nextCursor: payload?.nextCursor ?? null
    }
}
