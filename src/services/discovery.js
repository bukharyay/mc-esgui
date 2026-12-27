import { readJsonSafe, writeJsonAtomic } from '../fsUtil.js'

const commandTreeCache = new WeakMap()

export function extractCommandsFromPacket(packet) {
    if (!packet || !Array.isArray(packet.nodes)) return []
    const nodes = packet.nodes
    const rootIdx = Number.isInteger(packet.rootIndex) ? packet.rootIndex : 0
    const root = nodes[rootIdx]
    if (!root || !Array.isArray(root.children)) return []

    const getNodeType = (flags) => {
        if (flags && typeof flags === 'object') return flags.command_node_type
        return Number(flags) & 0x03
    }

    const seen = new Set()
    const out = []
    for (const childIdx of root.children) {
        const node = nodes[childIdx]
        if (!node || getNodeType(node.flags) !== 1) continue
        const raw = String(node.extraNodeData?.name ?? node.name ?? '').trim().replace(/^\/+/, '')
        if (!raw) continue
        const key = raw.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        out.push(raw.toLowerCase())
    }
    return out.sort((a, b) => a.localeCompare(b))
}

export function captureCommandTree(bot) {
    const client = bot?._client
    if (!bot || !client || typeof client.on !== 'function') return () => {}
    const onDeclare = (packet) => {
        const cmds = extractCommandsFromPacket(packet)
        if (cmds.length > 0) commandTreeCache.set(bot, cmds)
    }
    client.on('declare_commands', onDeclare)
    return () => {
        try {
            if (typeof client.removeListener === 'function') {
                client.removeListener('declare_commands', onDeclare)
            } else if (typeof client.off === 'function') {
                client.off('declare_commands', onDeclare)
            }
        } catch (_) {}
    }
}

export function getCachedCommands(bot) {
    if (!bot || typeof bot !== 'object') return []
    return commandTreeCache.get(bot) || []
}

function extractTabToken(raw) {
    if (typeof raw === 'string') return raw
    if (raw && typeof raw === 'object' && typeof raw.match === 'string') return raw.match
    return ''
}

function callTabComplete(bot, prefix, timeoutMs) {
    if (!bot || typeof bot.tabComplete !== 'function') return Promise.resolve([])
    let timer = null
    const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve([]), timeoutMs)
    })
    return Promise.race([
        Promise.resolve()
            .then(() => bot.tabComplete(prefix, false, false, timeoutMs))
            .then((res) => (Array.isArray(res) ? res.map(extractTabToken).filter(Boolean) : []))
            .catch(() => []),
        timeout
    ]).finally(() => {
        if (timer) clearTimeout(timer)
    })
}

export async function discoverShopSections(bot, shopCmd = '/shop', timeoutMs = 2500) {
    const cmd = String(shopCmd || '/shop').trim()
    const matches = await callTabComplete(bot, `${cmd} `, timeoutMs)
    const seen = new Set()
    const out = []
    for (const raw of matches) {
        const name = String(raw || '').trim().replace(/^\/+/, '').toLowerCase()
        if (!name || seen.has(name)) continue
        seen.add(name)
        out.push(name)
    }
    return out
}

export async function discoverCommands(bot, prefix = '/', timeoutMs = 2000) {
    const rawPrefix = String(prefix ?? '/')
    const query = rawPrefix.startsWith('/') ? rawPrefix : `/${rawPrefix}`
    const lastSpace = query.lastIndexOf(' ')
    const base = lastSpace >= 0 ? query.slice(0, lastSpace + 1) : ''

    if (lastSpace < 0) {
        const cached = getCachedCommands(bot)
        if (cached.length > 0) {
            const needle = query.slice(1).toLowerCase()
            const matched = needle
                ? cached.filter((cmd) => cmd.startsWith(needle))
                : cached
            return matched.slice(0, 50).map((cmd) => `/${cmd}`)
        }
    }

    const matches = await callTabComplete(bot, query, timeoutMs)
    const seen = new Set()
    const out = []
    for (const raw of matches) {
        const token = String(raw || '').trim()
        if (!token) continue
        let full
        if (token.startsWith('/')) {
            full = `/${token.replace(/^\/+/, '')}`
        } else if (base) {
            full = `${base}${token}`
        } else {
            full = `/${token}`
        }
        const key = full.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        out.push(full)
        if (out.length >= 50) break
    }
    return out
}

export function computeCrawlDrift({
    kind = 'unknown',
    prevCount = 0,
    nextCount = 0,
    unparsedCount = 0,
    prevSections = [],
    nextSections = []
} = {}) {
    const warnings = []

    const prevSec = Array.isArray(prevSections)
        ? [...new Set(prevSections.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean))]
        : []
    const nextSec = Array.isArray(nextSections)
        ? [...new Set(nextSections.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean))]
        : []

    if (prevSec.length > 0 && nextSec.length > 0) {
        const prevSet = new Set(prevSec)
        const nextSet = new Set(nextSec)
        const added = nextSec.filter((s) => !prevSet.has(s))
        const removed = prevSec.filter((s) => !nextSet.has(s))
        if (added.length > 0) {
            warnings.push(`[${kind}] section added: ${added.join(', ')}`)
        }
        if (removed.length > 0) {
            warnings.push(`[${kind}] section removed: ${removed.join(', ')}`)
        }
    }

    if (prevCount >= 4 && nextCount < prevCount * 0.5) {
        warnings.push(`[${kind}] item count dropped from ${prevCount} to ${nextCount}`)
    }

    if (unparsedCount > 0) {
        warnings.push(`[${kind}] ${unparsedCount} unparsed entries`)
    }

    return {
        level: warnings.length > 0 ? 'warn' : 'ok',
        warnings
    }
}

export function loadDriftState(filePath) {
    const raw = readJsonSafe(filePath, {})
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
}

export function saveDriftForKind(filePath, kind, result, extra = {}) {
    const current = loadDriftState(filePath)
    const next = {
        ...current,
        [kind]: {
            level: result?.level === 'warn' ? 'warn' : 'ok',
            warnings: Array.isArray(result?.warnings) ? result.warnings : [],
            updated_at: new Date().toISOString(),
            ...extra
        }
    }
    writeJsonAtomic(filePath, next)
    return next
}
