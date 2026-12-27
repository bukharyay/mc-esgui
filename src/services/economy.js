import { parseCompactNumber } from '../utils/number.js'

function normalizeName(s = '') {
    return String(s)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
}

function toActiveJobSet(activeJobs) {
    if (activeJobs == null) return null
    const set = new Set()
    for (const name of activeJobs) {
        const clean = String(name || '').trim().toLowerCase()
        if (clean) set.add(clean)
    }
    return set
}

function lookupJobBonus(outputId, action, jobsInfo, activeJobsOnly, activeSet = null) {
    let jobBonus = 0
    let jobXp = 0
    const jobSources = []
    if (!jobsInfo?.jobs) return { jobBonus, jobXp, jobSources }

    const normOut = normalizeName(outputId)
    for (const [jobName, job] of Object.entries(jobsInfo.jobs)) {
        const isActive = activeSet !== null ? activeSet.has(jobName.toLowerCase()) : Boolean(job?.active)
        if (activeJobsOnly && !isActive) continue
        const payouts = job?.actions?.[action]?.payouts || []
        const matches = payouts.filter((p) => normalizeName(p.target) === normOut)
        if (!matches.length) continue

        let matchedMoney = 0
        let matchedXp = 0
        for (const p of matches) {
            if (p.money != null && Number.isFinite(p.money)) matchedMoney += p.money
            if (p.xp != null && Number.isFinite(p.xp)) matchedXp += p.xp
        }
        jobBonus += matchedMoney
        jobXp += matchedXp
        jobSources.push(jobName)
    }

    return {
        jobBonus: Number(jobBonus.toFixed(4)),
        jobXp: Number(jobXp.toFixed(4)),
        jobSources
    }
}

export function findArbitrage(normalizedShop = [], recipes = [], options = {}) {
    const {
        jobsInfo = null,
        includeJobs = true,
        activeJobsOnly = true,
        activeJobs = null
    } = options || {}
    const activeSet = toActiveJobSet(activeJobs)

    const byId = new Map()
    const ambiguousIds = new Set()
    for (const item of normalizedShop) {
        if (!item || !item.id) continue
        if (!byId.has(item.id)) {
            byId.set(item.id, item)
        } else {
            const prev = byId.get(item.id)
            if ((prev.buy_unit ?? null) !== (item.buy_unit ?? null) || (prev.sell_unit ?? null) !== (item.sell_unit ?? null)) {
                ambiguousIds.add(item.id)
            }
        }
    }

    const results = []
    for (const recipe of recipes) {
        if (!recipe || !Array.isArray(recipe.inputs) || !Array.isArray(recipe.output)) continue
        let cost = 0
        let valid = true
        for (const [id, qty] of recipe.inputs) {
            if (ambiguousIds.has(id)) {
                valid = false
                break
            }
            const item = byId.get(id)
            if (!item || item.buy_unit == null) {
                valid = false
                break
            }
            cost += item.buy_unit * qty
        }
        const outId = recipe.output[0]
        if (ambiguousIds.has(outId)) continue
        const outItem = byId.get(outId)
        if (!valid || !outItem || outItem.sell_unit == null) continue

        const shopRevenue = Number((outItem.sell_unit * recipe.output[1]).toFixed(4))
        const action = recipe.action || 'craft'
        const bonus = includeJobs && jobsInfo
            ? lookupJobBonus(outId, action, jobsInfo, activeJobsOnly, activeSet)
            : { jobBonus: 0, jobXp: 0, jobSources: [] }

        const profit = Number(((shopRevenue + bonus.jobBonus) - cost).toFixed(4))
        results.push({
            recipe: recipe.name,
            output_id: outId,
            cost: Number(cost.toFixed(4)),
            shop_revenue: shopRevenue,
            revenue: shopRevenue,
            job_bonus: bonus.jobBonus,
            job_xp: bonus.jobXp,
            job_sources: bonus.jobSources,
            profit,
            roi_pct: cost > 0 ? Number(((profit / cost) * 100).toFixed(2)) : 0
        })
    }

    results.sort((a, b) => b.profit - a.profit)
    return results
}

export function rankActivities(normalizedShop = [], jobsInfo = { jobs: {} }, options = {}) {
    const activeSet = toActiveJobSet(options?.activeJobs ?? null)
    const shopById = new Map()
    for (const item of normalizedShop) {
        if (!item || item.sell_unit == null) continue
        const prev = shopById.get(item.id)
        if (!prev || item.sell_unit > prev.sell_unit) {
            shopById.set(item.id, item)
        }
    }

    const rows = []
    for (const [jobName, job] of Object.entries(jobsInfo?.jobs || {})) {
        const isActive = activeSet !== null ? activeSet.has(jobName.toLowerCase()) : Boolean(job?.active)
        for (const [action, actionData] of Object.entries(job?.actions || {})) {
            for (const p of actionData?.payouts || []) {
                const normId = normalizeName(p.target)
                const shopItem = shopById.get(normId) || null
                const jobMoney = p.money ?? 0
                const shopSell = shopItem ? shopItem.sell_unit : 0
                const combined = Number((jobMoney + shopSell).toFixed(4))

                rows.push({
                    job: jobName,
                    active: isActive,
                    action,
                    target: p.target,
                    id: normId,
                    job_money: p.money,
                    job_xp: p.xp,
                    shop_sell_unit: shopItem ? shopItem.sell_unit : null,
                    shop_buy_unit: shopItem ? shopItem.buy_unit : null,
                    combined_value: combined
                })
            }
        }
    }

    rows.sort((a, b) => b.combined_value - a.combined_value)
    return rows
}

function round4(n) {
    return Number(Number(n || 0).toFixed(4))
}

function buildBestShopSellMap(normalizedShop = []) {
    const shopById = new Map()
    for (const item of normalizedShop) {
        if (!item || item.sell_unit == null) continue
        const prev = shopById.get(item.id)
        if (!prev || item.sell_unit > prev.sell_unit) {
            shopById.set(item.id, item)
        }
    }
    return shopById
}

function parseQuestReward(raw) {
    if (raw == null) return null
    const m = String(raw).match(/\$\s*([0-9][0-9,]*(?:\.[0-9]+)?(?:\s*[kmb](?![A-Za-z0-9_]))?)/i)
    if (!m) return null
    return parseCompactNumber(m[1])
}

export function parseQuestObjective(line) {
    if (typeof line !== 'string') return null
    const m = line.trim().match(/^([A-Za-z]+)\s+(.+?)\s+(\d+)\s*\/\s*(\d+)$/)
    if (!m) return null
    const done = Number(m[3])
    const total = Number(m[4])
    if (!Number.isFinite(done) || !Number.isFinite(total)) return null
    return {
        action: m[1].toLowerCase(),
        target: m[2].trim(),
        done,
        total,
        remaining: Math.max(0, total - done)
    }
}

export function evaluateQuests(quests = [], normalizedShop = [], jobsInfo = { jobs: {} }) {
    const shopById = buildBestShopSellMap(normalizedShop)
    const jobsMap = new Map()
    for (const [name, data] of Object.entries(jobsInfo?.jobs || {})) {
        jobsMap.set(name.toLowerCase(), data)
    }

    return (Array.isArray(quests) ? quests : []).map((quest) => {
        const rewardNum = parseQuestReward(quest?.reward)
        const jobData = jobsMap.get(String(quest?.job || '').toLowerCase()) || null
        const rawObjectives = Array.isArray(quest?.objectives) ? quest.objectives : []
        const isCompleted = Boolean(quest?.completed)

        const objectivesEval = []
        let remainingJobMoney = 0
        let remainingJobXp = 0
        let remainingShopSell = 0
        let jobMatchedCount = 0
        let shopMatchedCount = 0

        for (const line of rawObjectives) {
            const parsed = parseQuestObjective(line)
            if (!parsed) continue
            const remaining = isCompleted ? 0 : parsed.remaining
            const normTarget = normalizeName(parsed.target)

            const payouts = jobData?.actions?.[parsed.action]?.payouts || []
            const jobMatches = payouts.filter((p) => normalizeName(p.target) === normTarget)
            const hasJobMatch = jobMatches.length > 0
            let unitJobMoney = 0
            let unitJobXp = 0
            for (const p of jobMatches) {
                if (p.money != null && Number.isFinite(p.money)) unitJobMoney += p.money
                if (p.xp != null && Number.isFinite(p.xp)) unitJobXp += p.xp
            }
            if (hasJobMatch) jobMatchedCount++

            const shopItem = shopById.get(normTarget) || null
            const hasShopMatch = shopItem != null && shopItem.sell_unit != null
            const unitShopSell = hasShopMatch ? shopItem.sell_unit : 0
            if (hasShopMatch) shopMatchedCount++

            const objJobMoney = round4(remaining * unitJobMoney)
            const objJobXp = round4(remaining * unitJobXp)
            const objShopSell = round4(remaining * unitShopSell)

            remainingJobMoney += objJobMoney
            remainingJobXp += objJobXp
            remainingShopSell += objShopSell

            objectivesEval.push({
                raw: line,
                action: parsed.action,
                target: parsed.target,
                id: normTarget,
                done: parsed.done,
                total: parsed.total,
                remaining,
                job_matched: hasJobMatch,
                shop_matched: hasShopMatch,
                unit_job_money: round4(unitJobMoney),
                unit_job_xp: round4(unitJobXp),
                unit_shop_sell: hasShopMatch ? round4(unitShopSell) : null,
                remaining_job_money: objJobMoney,
                remaining_job_xp: objJobXp,
                remaining_shop_sell: objShopSell
            })
        }

        const totalObjs = objectivesEval.length
        remainingJobMoney = round4(remainingJobMoney)
        remainingJobXp = round4(remainingJobXp)
        remainingShopSell = round4(remainingShopSell)
        const estimatedValue = isCompleted
            ? round4(rewardNum ?? 0)
            : round4((rewardNum ?? 0) + remainingJobMoney + remainingShopSell)

        return {
            ...quest,
            reward_num: rewardNum,
            objectives_eval: objectivesEval,
            remaining_job_money: remainingJobMoney,
            remaining_job_xp: remainingJobXp,
            remaining_shop_sell: remainingShopSell,
            estimated_value: estimatedValue,
            job_coverage_pct: totalObjs > 0 ? Math.round((jobMatchedCount / totalObjs) * 100) : 0,
            shop_coverage_pct: totalObjs > 0 ? Math.round((shopMatchedCount / totalObjs) * 100) : 0
        }
    })
}
