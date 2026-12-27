export const VALID_AUTO_SYNC_KINDS = ['shop', 'jobs', 'quests', 'leaderboard']
export const DEFAULT_AUTO_SYNC_CRON = '0 */6 * * *'
export const MIN_CRON_INTERVAL_MS = 5 * 60 * 1000

const FIELD_SPECS = [
    { key: 'minutes', label: 'minute', min: 0, max: 59 },
    { key: 'hours', label: 'hour', min: 0, max: 23 },
    { key: 'doms', label: 'day-of-month', min: 1, max: 31 },
    { key: 'months', label: 'month', min: 1, max: 12 },
    { key: 'dows', label: 'day-of-week', min: 0, max: 7, wrapDow: true }
]

function parseIntStrict(raw, label) {
    if (!/^\d+$/.test(raw)) {
        throw new Error(`Invalid ${label} value "${raw}".`)
    }
    return Number(raw)
}

function parseField(raw, spec) {
    const out = new Set()
    const isWildcard = raw === '*'
    const parts = raw.split(',')
    for (const part of parts) {
        const trimmed = part.trim()
        if (!trimmed) throw new Error(`Empty token in ${spec.label} field.`)
        const [rangePart, stepPart] = trimmed.split('/')
        if (trimmed.split('/').length > 2) {
            throw new Error(`Invalid step syntax "${trimmed}" in ${spec.label} field.`)
        }
        const step = stepPart !== undefined ? parseIntStrict(stepPart, spec.label) : 1
        if (step <= 0) {
            throw new Error(`Step must be > 0 in ${spec.label} field.`)
        }
        let start
        let end
        if (rangePart === '*') {
            start = spec.min
            end = spec.wrapDow ? 6 : spec.max
        } else if (rangePart.includes('-')) {
            const bounds = rangePart.split('-')
            if (bounds.length !== 2) {
                throw new Error(`Invalid range "${rangePart}" in ${spec.label} field.`)
            }
            start = parseIntStrict(bounds[0], spec.label)
            end = parseIntStrict(bounds[1], spec.label)
            if (start > end) {
                throw new Error(`Range start > end "${rangePart}" in ${spec.label} field.`)
            }
        } else {
            start = parseIntStrict(rangePart, spec.label)
            end = stepPart !== undefined ? (spec.wrapDow ? 6 : spec.max) : start
        }

        if (start < spec.min || end > spec.max) {
            throw new Error(`Value out of range (${spec.min}-${spec.max}) in ${spec.label} field.`)
        }

        for (let v = start; v <= end; v += step) {
            out.add(spec.wrapDow && v === 7 ? 0 : v)
        }
    }
    if (out.size === 0) {
        throw new Error(`Empty schedule in ${spec.label} field.`)
    }
    return { values: out, isWildcard }
}

export function parseCron(expr) {
    const normalized = String(expr ?? '').trim().replace(/\s+/g, ' ')
    if (!normalized) {
        throw new Error('Cron expression cannot be empty.')
    }
    const tokens = normalized.split(' ')
    if (tokens.length !== 5) {
        throw new Error('Cron expression must have exactly 5 fields (min hour dom mon dow).')
    }
    const parsed = { expression: normalized }
    FIELD_SPECS.forEach((spec, idx) => {
        const { values, isWildcard } = parseField(tokens[idx], spec)
        parsed[spec.key] = values
        parsed[`${spec.key}Wildcard`] = isWildcard
    })
    return parsed
}

function matchesDate(parsed, date) {
    if (!parsed.months.has(date.getMonth() + 1)) return false
    if (!parsed.hours.has(date.getHours())) return false
    if (!parsed.minutes.has(date.getMinutes())) return false

    const domMatch = parsed.doms.has(date.getDate())
    const dowMatch = parsed.dows.has(date.getDay())
    if (parsed.domsWildcard || parsed.dowsWildcard) {
        return domMatch && dowMatch
    }
    // Standard cron OR semantics when both dom and dow are restricted
    return domMatch || dowMatch
}

export function getNextCronRun(exprOrParsed, fromDate = new Date()) {
    const parsed = typeof exprOrParsed === 'string' ? parseCron(exprOrParsed) : exprOrParsed
    const start = fromDate instanceof Date ? new Date(fromDate.getTime()) : new Date(fromDate)
    if (Number.isNaN(start.getTime())) return null

    // Strictly after fromDate, rounded up to the next whole minute
    start.setSeconds(0, 0)
    start.setMinutes(start.getMinutes() + 1)

    const limitMs = start.getTime() + 366 * 24 * 60 * 60 * 1000
    const cur = new Date(start.getTime())

    while (cur.getTime() <= limitMs) {
        if (!parsed.months.has(cur.getMonth() + 1)) {
            cur.setMonth(cur.getMonth() + 1, 1)
            cur.setHours(0, 0, 0, 0)
            continue
        }
        const domMatch = parsed.doms.has(cur.getDate())
        const dowMatch = parsed.dows.has(cur.getDay())
        const dayOk = (parsed.domsWildcard || parsed.dowsWildcard) ? (domMatch && dowMatch) : (domMatch || dowMatch)
        if (!dayOk) {
            cur.setDate(cur.getDate() + 1)
            cur.setHours(0, 0, 0, 0)
            continue
        }
        if (!parsed.hours.has(cur.getHours())) {
            cur.setHours(cur.getHours() + 1, 0, 0, 0)
            continue
        }
        if (!parsed.minutes.has(cur.getMinutes())) {
            cur.setMinutes(cur.getMinutes() + 1, 0, 0)
            continue
        }
        if (matchesDate(parsed, cur)) return new Date(cur.getTime())
        cur.setMinutes(cur.getMinutes() + 1, 0, 0)
    }
    return null
}

export function validateCronSchedule(expr, fromDate = new Date()) {
    let parsed
    try {
        parsed = parseCron(expr)
    } catch (err) {
        return { ok: false, message: err?.message || 'Invalid cron expression.' }
    }
    const first = getNextCronRun(parsed, fromDate)
    if (!first) {
        return { ok: false, message: 'Cron expression has no upcoming run within 1 year.' }
    }
    const second = getNextCronRun(parsed, first)
    if (second && (second.getTime() - first.getTime()) < MIN_CRON_INTERVAL_MS) {
        return { ok: false, message: 'Auto-sync interval must be at least 5 minutes.' }
    }
    return {
        ok: true,
        expression: parsed.expression,
        nextRunAt: first.toISOString()
    }
}
