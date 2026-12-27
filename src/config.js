import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_ENV_PATH = path.resolve(__dirname, '..', '.env')

function parseBool(value, defaultValue) {
    if (value == null || value === '') return defaultValue
    const normalized = String(value).trim().toLowerCase()
    if (['false', '0', 'no', 'off'].includes(normalized)) return false
    if (['true', '1', 'yes', 'on'].includes(normalized)) return true
    return defaultValue
}

function parsePort(value, fallback) {
    const parsed = Number(value)
    return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : fallback
}

function normalizeCmd(raw, fallback) {
    const cleaned = String(raw ?? '').trim().replace(/\s+/g, ' ')
    const target = cleaned || fallback
    const stripped = target.replace(/^\/+/, '').trim()
    return stripped ? `/${stripped}` : fallback
}

function parseTrustedHosts(raw) {
    const items = String(raw ?? '').split(',')
    const seen = new Set()
    const out = []
    for (const part of items) {
        let host = part.trim().toLowerCase()
        if (!host) continue
        host = host.replace(/^https?:\/\//, '').split('/')[0]
        if (host.startsWith('[')) {
            const end = host.indexOf(']')
            if (end > 0) host = host.slice(0, end + 1)
        } else {
            const colon = host.lastIndexOf(':')
            if (colon > 0) host = host.slice(0, colon)
        }
        if (!host || seen.has(host)) continue
        seen.add(host)
        out.push(host)
    }
    return out
}

function parsePositiveHours(value, fallback) {
    const parsed = Number(value)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function parseTimeoutMs(value, fallback = 8000) {
    const parsed = Number(value)
    if (!Number.isFinite(parsed) || parsed < 1000) return fallback
    return Math.min(30000, Math.round(parsed))
}

function normalizeBridgeUrl(raw) {
    const trimmed = String(raw ?? '').trim().replace(/\/+$/, '')
    if (!trimmed) return ''
    try {
        const u = new URL(trimmed)
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
        return u.toString().replace(/\/+$/, '')
    } catch (_) {
        return ''
    }
}

export function parseSpawnPos(raw) {
    if (raw == null) return null
    const parts = String(raw).split(',').map((s) => s.trim())
    if (parts.length !== 3 || parts.some((p) => !p)) return null
    const nums = parts.map(Number)
    if (nums.some((n) => !Number.isFinite(n))) return null
    return { x: nums[0], y: nums[1], z: nums[2] }
}

export function isLoopbackHost(host) {
    const normalized = String(host || '').trim().toLowerCase()
    return normalized === '127.0.0.1'
        || normalized === 'localhost'
        || normalized === '::1'
        || normalized === '[::1]'
}

export function assertLoopbackHost(host, allowRemote = false) {
    if (allowRemote) return
    if (!isLoopbackHost(host)) {
        throw new Error(`Refusing non-loopback web host "${host}". Use a loopback host or pass --allow-remote.`)
    }
}

function parseAuthMode(raw) {
    const val = String(raw || '').trim().toLowerCase()
    return val === 'microsoft' ? 'microsoft' : 'offline'
}

function parseDataSource(raw) {
    const val = String(raw || '').trim().toLowerCase()
    if (val === 'bridge' || val === 'bot') return val
    return 'auto'
}

function parseBridgeAuthScheme(raw) {
    const val = String(raw || '').trim().toLowerCase()
    return val === 'v2' ? 'v2' : 'v1'
}

export function loadConfig(env = process.env, { loadEnv = true } = {}) {
    if (loadEnv) {
        try {
            process.loadEnvFile?.(DEFAULT_ENV_PATH)
        } catch (_) {
            // Missing .env is valid for --offline mode
        }
    }

    const username = (env.MC_USERNAME || '').trim()
    return {
        host: (env.MC_HOST || 'localhost').trim(),
        port: parsePort(env.MC_PORT, 25568),
        username,
        version: (env.MC_VERSION || '26.1').trim(),
        serverTarget: (env.MC_SERVER_TARGET || '').trim(),
        auth: parseAuthMode(env.MC_AUTH),
        allowMicrosoftAuth: parseBool(env.MC_ALLOW_MICROSOFT_AUTH, false),
        dataSource: parseDataSource(env.MC_DATA_SOURCE),
        proxyCheck: parseBool(env.MC_PROXY_CHECK, true),
        nerdIcons: parseBool(env.MC_NERD_ICONS, false),
        webHost: (env.MC_WEB_HOST || '127.0.0.1').trim(),
        webPort: parsePort(env.MC_WEB_PORT, 4173),
        webTrustedHosts: parseTrustedHosts(env.MC_WEB_TRUSTED_HOSTS),
        webTrustCf: parseBool(env.MC_WEB_TRUST_CF, false),
        commands: {
            shop: normalizeCmd(env.MC_CMD_SHOP, '/shop'),
            jobs: normalizeCmd(env.MC_CMD_JOBS, '/jobs'),
            quests: normalizeCmd(env.MC_CMD_QUESTS, '/quests'),
            riwayat: normalizeCmd(env.MC_CMD_RIWAYAT, '/riwayat'),
            bal: normalizeCmd(env.MC_CMD_BAL, '/bal'),
            baltop: normalizeCmd(env.MC_CMD_BALTOP, '/baltop')
        },
        guest: {
            username: (env.MC_GUEST_USERNAME || 'mc-esgui').trim() || 'mc-esgui',
            spawnPos: parseSpawnPos(env.MC_GUEST_SPAWN_POS),
            returnCmd: normalizeCmd(env.MC_GUEST_RETURN_CMD, '/spawn')
        },
        authConfig: {
            adminUsername: (env.MC_ADMIN_USERNAME || 'admin').trim() || 'admin',
            adminPassword: String(env.MC_ADMIN_PASSWORD ?? ''),
            adminMcUsername: (env.MC_ADMIN_MC_USERNAME || username || '').trim(),
            sessionTtlHours: parsePositiveHours(env.MC_SESSION_TTL_HOURS, 168)
        },
        bridge: {
            enabled: parseBool(env.MC_BRIDGE_ENABLED, false),
            url: normalizeBridgeUrl(env.MC_BRIDGE_URL),
            secret: String(env.MC_BRIDGE_SECRET ?? '').trim(),
            timeoutMs: parseTimeoutMs(env.MC_BRIDGE_TIMEOUT_MS, 8000),
            authScheme: parseBridgeAuthScheme(env.MC_BRIDGE_AUTH_SCHEME),
            keyId: String(env.MC_BRIDGE_KEY_ID ?? '').trim() || 'k1',
            caFile: String(env.MC_BRIDGE_CA_FILE ?? '').trim()
        }
    }
}

export function assertOnlineConfig(cfg) {
    if (!cfg || !String(cfg.username || '').trim()) {
        throw new Error('MC_USERNAME is not set. Configure .env before connecting online.')
    }
}
