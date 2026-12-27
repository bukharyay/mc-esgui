import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadConfig, assertLoopbackHost, isLoopbackHost } from './config.js'
import { createAuthStore, hashSessionToken } from './auth/store.js'
import { createSessionManager } from './sessionManager.js'
import { createMcClient, checkTcpPort } from './mc/connection.js'
import { makeShopItemKeys, computePriceDeltas, loadItemPriceSeries, loadLatestShopSnapshotTime, saveShopSnapshot } from './services/history.js'
import { crawlShop, searchShop } from './services/shop.js'
import { findArbitrage, rankActivities, evaluateQuests } from './services/economy.js'
import { syncJobsInfo, fetchJobsQuests, fetchJobsStats, parseJobsQuestsWindow } from './services/jobs.js'
import { discoverCommands, computeCrawlDrift, saveDriftForKind } from './services/discovery.js'
import { fetchRiwayat } from './services/riwayat.js'
import { fetchServerQuests } from './services/serverQuests.js'
import { fetchBaltop, fetchJobsToplist, fetchAllJobsToplists, normalizeJobsToplistStore } from './services/leaderboard.js'
import { DATA_DIR, dataPath, HISTORY_DIR, loadLocalDatasets, savePlayerState, writeJsonAtomic } from './storage.js'
import { readJsonSafe } from './fsUtil.js'
import { sortRows } from './utils/tableSort.js'
import { getNextCronRun, validateCronSchedule, VALID_AUTO_SYNC_KINDS } from './utils/cron.js'
import { getItemStackSize } from './utils/mcData.js'
import { buildExpandedRecipes } from './services/recipes.js'
import {
    createBridgeClient,
    formatEnchantEntry,
    shouldUseBridge,
    validateBridgeOrderRequest,
    loadUserOrders,
    appendUserOrder
} from './services/bridge.js'
import {
    normalizeBridgeShop,
    normalizeBridgeJobs,
    normalizeBridgeServerQuests,
    normalizeBridgeLeaderboard,
    normalizeBridgePlayerJobs,
    normalizeBridgePlayerQuests,
    normalizeBridgePlayerRiwayat
} from './services/bridgeAdapter.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_DIST_DIR = path.resolve(__dirname, '..', 'web', 'dist')
const MAX_BODY_BYTES = 65536
const SESSION_COOKIE = 'mc_esgui_session'
const RATE_LIMIT_MAX = 10
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000
const REGISTER_LIMIT_MAX = 10
const REGISTER_LIMIT_WINDOW_MS = 60 * 60 * 1000
const MAX_RATE_BUCKETS = 5000
const MAX_SSE_CLIENTS = 100
const MAX_SSE_PER_IP = 10
const MAX_SSE_WRITABLE_BYTES = 64 * 1024
const SECURITY_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "frame-ancestors 'none'"
}
const VALID_PUBLIC_SYNC_KINDS = new Set(['shop', 'jobs', 'quests', 'leaderboard'])
const VALID_USER_SYNC_KINDS = new Set(['shop', 'jobs', 'quests', 'riwayat', 'leaderboard'])
const EMPTY_RIWAYAT = {
    captured_at: null,
    items: [],
    summary: { totalBuy: 0, totalSell: 0, netCashflow: 0, countBuy: 0, countSell: 0, byDay: [], topExpenses: [], topIncome: [] },
    unparsedCount: 0
}
const EMPTY_JOBS_STATS = { captured_at: null, stats: {}, limit: null }

const USE_COLOR = Boolean(process.stdout.isTTY && !process.env.NO_COLOR)
const C = {
    reset: USE_COLOR ? '\x1b[0m' : '',
    dim: USE_COLOR ? '\x1b[2m' : '',
    bold: USE_COLOR ? '\x1b[1m' : '',
    green: USE_COLOR ? '\x1b[32m' : '',
    yellow: USE_COLOR ? '\x1b[33m' : '',
    red: USE_COLOR ? '\x1b[31m' : '',
    cyan: USE_COLOR ? '\x1b[36m' : '',
    blue: USE_COLOR ? '\x1b[34m' : '',
    magenta: USE_COLOR ? '\x1b[35m' : ''
}

function formatPrettyLog(tag, msg) {
    const ts = new Date().toLocaleTimeString('en-GB', { hour12: false })
    let tagColor = C.cyan
    let bodyColor = ''
    if (tag === 'BOOT') tagColor = `${C.bold}${C.cyan}`
    else if (tag === 'PROXY') {
        tagColor = C.cyan
        bodyColor = msg.includes('-> UP') ? C.green : C.red
    } else if (tag === 'GUEST') {
        tagColor = C.blue
        if (msg.includes('-> online')) bodyColor = C.green
        else if (msg.includes('-> connecting') || msg.includes('-> cooldown')) bodyColor = C.yellow
        else if (msg.includes('-> error')) bodyColor = C.red
    } else if (tag === 'GUEST-SYNC' || tag === 'AUTO-SYNC') tagColor = C.magenta
    else if (tag === 'SSE') {
        tagColor = C.blue
        bodyColor = msg.startsWith('close') ? C.dim : C.green
    } else if (tag === 'HTTP') {
        const m = msg.match(/->\s*(\d{3})/)
        const code = m ? Number(m[1]) : 200
        tagColor = code >= 500 ? C.red : (code >= 400 ? C.yellow : C.green)
        bodyColor = code >= 500 ? C.red : (code >= 400 ? C.yellow : '')
    } else if (tag === 'REJECT') {
        tagColor = `${C.bold}${C.red}`
        bodyColor = C.red
    }
    const label = `[${tag}]`.padEnd(12)
    return `${C.dim}${ts}${C.reset} ${tagColor}${label}${C.reset} ${bodyColor}${msg}${bodyColor ? C.reset : ''}`
}

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
    '.txt': 'text/plain; charset=utf-8'
}

export function parseServerArgs(argv = []) {
    let online = false
    let dev = false
    let allowRemote = false
    let port = null

    for (let i = 0; i < argv.length; i++) {
        const arg = String(argv[i])
        if (arg === '--online') {
            online = true
        } else if (arg === '--dev') {
            dev = true
        } else if (arg === '--allow-remote') {
            allowRemote = true
        } else if (arg === '--port' && i + 1 < argv.length) {
            const parsed = Number(argv[++i])
            port = Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : null
        } else if (arg.startsWith('--port=')) {
            const parsed = Number(arg.slice('--port='.length))
            port = Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : null
        }
    }

    return { online, dev, allowRemote, port }
}

function normalizeBindHost(host) {
    const raw = String(host || '').trim()
    if (raw.startsWith('[') && raw.endsWith(']')) {
        return raw.slice(1, -1)
    }
    return raw
}

function formatUrlHost(host) {
    const unbracketed = normalizeBindHost(host)
    return unbracketed.includes(':') ? `[${unbracketed}]` : unbracketed
}

function isWildcardBindHost(host) {
    const unbracketed = normalizeBindHost(host).toLowerCase()
    return unbracketed === '0.0.0.0' || unbracketed === '::'
}

function buildAllowedHosts(webHost, allowRemote) {
    const hosts = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])
    if (allowRemote && webHost) {
        const norm = normalizeBindHost(webHost).toLowerCase()
        hosts.add(norm)
        if (norm.includes(':')) hosts.add(`[${norm}]`)
    }
    return hosts
}

function parseHostHeader(hostHeader) {
    const raw = String(hostHeader || '').trim().toLowerCase()
    if (!raw) return null
    if (raw.startsWith('[')) {
        const end = raw.indexOf(']')
        if (end < 0) return null
        const hostname = raw.slice(0, end + 1)
        const rest = raw.slice(end + 1)
        if (!rest) return { hostname, port: null }
        if (!rest.startsWith(':')) return null
        const port = Number(rest.slice(1))
        return Number.isInteger(port) ? { hostname, port } : null
    }
    const colon = raw.lastIndexOf(':')
    if (colon < 0) return { hostname: raw, port: null }
    const hostname = raw.slice(0, colon)
    const port = Number(raw.slice(colon + 1))
    return Number.isInteger(port) ? { hostname, port } : null
}

function isLoopbackIp(addr) {
    const s = String(addr || '').trim().toLowerCase()
    return s === '127.0.0.1' || s === '::1' || s === '::ffff:127.0.0.1'
}

export function resolveClientIp(req, { trustedHosts = [], trustCfHeader = false } = {}) {
    const remote = String(req?.socket?.remoteAddress || '').trim()
    const hostParsed = parseHostHeader(req?.headers?.host)
    const trustedSet = new Set(
        (Array.isArray(trustedHosts) ? trustedHosts : [])
            .map((h) => String(h || '').trim().toLowerCase())
            .filter(Boolean)
    )
    if (isLoopbackIp(remote) && hostParsed && trustedSet.has(hostParsed.hostname)) {
        if (trustCfHeader) {
            const cfIp = String(req?.headers?.['cf-connecting-ip'] || '').trim()
            if (cfIp && net.isIP(cfIp) !== 0) return cfIp
        }
        const xffParts = String(req?.headers?.['x-forwarded-for'] || '')
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean)
        if (xffParts.length > 0) return xffParts[xffParts.length - 1]
    }
    return remote || 'unknown'
}

function parseCookies(header) {
    const out = {}
    if (!header) return out
    for (const part of String(header).split(';')) {
        const eq = part.indexOf('=')
        if (eq < 0) continue
        const k = part.slice(0, eq).trim()
        const v = part.slice(eq + 1).trim()
        if (!k) continue
        try {
            out[k] = decodeURIComponent(v)
        } catch (_) {
            out[k] = v
        }
    }
    return out
}

function isHttpsRequest(req, { trustedHosts = [] } = {}) {
    if (req?.socket?.encrypted) return true
    const remote = String(req?.socket?.remoteAddress || '').trim()
    const hostParsed = parseHostHeader(req?.headers?.host)
    const trustedSet = new Set(
        (Array.isArray(trustedHosts) ? trustedHosts : [])
            .map((h) => String(h || '').trim().toLowerCase())
            .filter(Boolean)
    )
    if (isLoopbackIp(remote) && hostParsed && trustedSet.has(hostParsed.hostname)) {
        const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',').map((p) => p.trim().toLowerCase()).filter(Boolean).pop()
        if (proto === 'https') return true
    }
    return false
}

function buildCookieHeader(token, { maxAgeSec, isHttps }) {
    const parts = [
        `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
        'Path=/',
        'HttpOnly',
        'SameSite=Lax',
        `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`
    ]
    if (isHttps) parts.push('Secure')
    return parts.join('; ')
}

export function isAllowedHost(hostHeader, { webHost, port, allowRemote = false, trustedHosts = [] }) {
    const parsed = parseHostHeader(hostHeader)
    if (!parsed) return false
    const trustedSet = new Set((Array.isArray(trustedHosts) ? trustedHosts : []).map((h) => String(h || '').trim().toLowerCase()).filter(Boolean))
    if (trustedSet.has(parsed.hostname)) {
        return true
    }
    const wildcardAllowed = allowRemote && isWildcardBindHost(webHost)
    if (!wildcardAllowed) {
        const allowedHosts = buildAllowedHosts(webHost, allowRemote)
        if (!allowedHosts.has(parsed.hostname)) return false
    }
    if (Number.isInteger(port) && port > 0) {
        return parsed.port === port
    }
    return true
}

export function isAllowedOrigin(originHeader, { webHost, port, dev = false, allowRemote = false, trustedHosts = [] }) {
    if (!originHeader) return true
    let url
    try {
        url = new URL(originHeader)
    } catch (_) {
        return false
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    const hostname = url.hostname.toLowerCase()
    const originPort = url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80)

    const trustedSet = new Set((Array.isArray(trustedHosts) ? trustedHosts : []).map((h) => String(h || '').trim().toLowerCase()).filter(Boolean))
    if (trustedSet.has(hostname)) {
        return url.protocol === 'https:'
    }

    const allowedHosts = buildAllowedHosts(webHost, allowRemote)
    if (!allowedHosts.has(hostname)) return false
    if (originPort === port) return true
    if (dev && isLoopbackHost(hostname) && originPort === 5173) return true
    return false
}

function isSafeRealFile(realRoot, candidate) {
    try {
        const lstat = fs.lstatSync(candidate)
        if (lstat.isSymbolicLink() || !lstat.isFile()) return false
        const realCandidate = fs.realpathSync(candidate)
        return realCandidate === realRoot || realCandidate.startsWith(realRoot + path.sep)
    } catch (_) {
        return false
    }
}

export function resolveStaticPath(distDir, urlPathname) {
    let decoded
    try {
        decoded = decodeURIComponent(String(urlPathname || '/'))
    } catch (_) {
        return null
    }
    if (decoded.includes('\0')) return null

    const root = path.resolve(distDir)
    let realRoot
    try {
        realRoot = fs.realpathSync(root)
    } catch (_) {
        return null
    }
    const normalizedRel = decoded.replace(/^\/+/, '')
    const candidate = path.resolve(root, normalizedRel || 'index.html')
    if (candidate !== root && !candidate.startsWith(root + path.sep)) {
        return null
    }

    if (isSafeRealFile(realRoot, candidate)) {
        return { filePath: candidate, isFallback: false }
    }

    if (!path.extname(decoded) && !decoded.startsWith('/api/')) {
        const indexPath = path.join(root, 'index.html')
        if (isSafeRealFile(realRoot, indexPath)) {
            return { filePath: indexPath, isFallback: true }
        }
    }

    return null
}

export function filterExtraLore(lore = []) {
    return lore
        .map((l) => String(l || '').trim())
        .filter((l) => {
            if (!l) return false
            if (/^(buy price|sell price|usage:|cannot be bought|cannot be sold|left click|right click|shift\s*\+)/i.test(l)) return false
            if (/^[\u25a0\u255a\u00bb\s]*\$\s*[0-9]/.test(l) || /cannot be bought|cannot be sold/i.test(l)) return false
            if (/click to (buy|sell)/i.test(l)) return false
            return true
        })
}

export function enrichShopItems({
    shopNormalized = [],
    shopCatalog = [],
    shopHistoryPrev = null,
    query = '',
    filter = 'all',
    sort = '',
    dir = 'asc'
} = {}) {
    const keys = makeShopItemKeys(shopNormalized)
    const deltas = computePriceDeltas(shopNormalized, shopHistoryPrev)

    const catalogBySlot = new Map()
    for (const c of shopCatalog) {
        if (!c) continue
        catalogBySlot.set(`${c.path ?? ''}|${c.page ?? 1}|${c.slot ?? ''}|${c.id ?? ''}`, c)
    }

    const enrichedAll = shopNormalized.map((item, idx) => {
        const key = keys[idx]
        const d = deltas.get(key) || {
            buy_delta: null,
            sell_delta: null,
            buy_pct: null,
            sell_pct: null,
            is_new: false
        }
        const cat = catalogBySlot.get(`${item.path ?? ''}|${item.page ?? 1}|${item.slot ?? ''}|${item.id ?? ''}`)
        return {
            ...item,
            key,
            ...d,
            stackSize: item.stackSize ?? getItemStackSize(item.id),
            extraLore: filterExtraLore(cat?.lore || [])
        }
    })

    const matchedSet = new Set(searchShop(shopNormalized, { query, filter }))
    const filtered = enrichedAll.filter((_, idx) => matchedSet.has(shopNormalized[idx]))
    const sorted = sort
        ? sortRows(filtered, { key: sort, dir: dir === 'desc' ? 'desc' : 'asc' })
        : filtered

    return {
        items: sorted,
        total: sorted.length,
        historyCapturedAt: shopHistoryPrev?.captured_at || null
    }
}

function sendJson(res, status, payload, extraHeaders = {}) {
    const body = JSON.stringify(payload)
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(body),
        ...SECURITY_HEADERS,
        ...extraHeaders
    })
    res.end(body)
}

function parseBoolParam(val, fallback) {
    if (val == null || val === '') return fallback
    const norm = String(val).toLowerCase()
    if (norm === 'true' || norm === '1') return true
    if (norm === 'false' || norm === '0') return false
    return fallback
}

function getRequestPathname(rawUrl) {
    const qIdx = rawUrl.indexOf('?')
    return qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl
}

function readJsonBody(req, { requireJsonIfPresent = true } = {}) {
    return new Promise((resolve) => {
        const contentType = String(req.headers['content-type'] || '').toLowerCase()
        const hasBodyHint = Number(req.headers['content-length'] || 0) > 0 || Boolean(req.headers['transfer-encoding'])
        if (requireJsonIfPresent && hasBodyHint && !contentType.includes('application/json')) {
            req.resume()
            resolve({ ok: false, status: 415, reason: 'unsupported-media-type', message: 'Expected Content-Type: application/json.' })
            return
        }

        const chunks = []
        let size = 0
        let aborted = false
        req.on('data', (chunk) => {
            if (aborted) return
            size += chunk.length
            if (size > MAX_BODY_BYTES) {
                aborted = true
                req.resume()
                resolve({ ok: false, status: 413, reason: 'payload-too-large', message: `Body exceeds ${MAX_BODY_BYTES} bytes.` })
                return
            }
            chunks.push(chunk)
        })
        req.on('end', () => {
            if (aborted) return
            const raw = Buffer.concat(chunks).toString('utf8').trim()
            if (!raw) {
                resolve({ ok: true, data: {} })
                return
            }
            if (requireJsonIfPresent && !contentType.includes('application/json')) {
                resolve({ ok: false, status: 415, reason: 'unsupported-media-type', message: 'Expected Content-Type: application/json.' })
                return
            }
            try {
                const parsed = JSON.parse(raw)
                resolve({ ok: true, data: parsed && typeof parsed === 'object' ? parsed : {} })
            } catch (_) {
                resolve({ ok: false, status: 400, reason: 'invalid-json', message: 'Invalid JSON request body.' })
            }
        })
        req.on('error', () => {
            if (aborted) return
            resolve({ ok: false, status: 400, reason: 'read-error', message: 'Failed to read request body.' })
        })
    })
}

function buildJobsInfoView(jobsInfo, activeJobsList = null) {
    const srcJobs = jobsInfo?.jobs || {}
    const activeSet = activeJobsList === null
        ? null
        : new Set(activeJobsList.map((n) => String(n || '').toLowerCase()))
    const jobs = {}
    for (const [name, rec] of Object.entries(srcJobs)) {
        if (!rec || typeof rec !== 'object') continue
        if (activeSet === null) {
            const { active: _strip, ...rest } = rec
            jobs[name] = rest
        } else {
            jobs[name] = { ...rec, active: activeSet.has(name.toLowerCase()) }
        }
    }
    return { collected_at: jobsInfo?.collected_at ?? null, jobs }
}

function stripQuestForGuest(quest) {
    if (!quest || typeof quest !== 'object') return null
    const objectives = Array.isArray(quest.objectives)
        ? quest.objectives.map((line) => String(line || '').replace(/\b\d+\s*\/\s*(\d+)\b/, '0/$1'))
        : []
    return {
        ...quest,
        progress: '',
        completed: false,
        skipsLeft: null,
        objectives
    }
}

function flattenDriftWarnings(driftState) {
    if (!driftState || typeof driftState !== 'object') return []
    const out = []
    for (const [kind, info] of Object.entries(driftState)) {
        if (!info || info.level !== 'warn' || !Array.isArray(info.warnings)) continue
        for (const msg of info.warnings) {
            out.push({ kind, level: info.level, message: String(msg) })
        }
    }
    return out
}

export function createWebServer(options = {}) {
    const {
        config,
        initialData,
        dev = false,
        allowRemote = false,
        online = false,
        distDir = DEFAULT_DIST_DIR,
        dataDir = DATA_DIR,
        authDir = dataDir,
        historyDir = HISTORY_DIR,
        driftFilePath = path.join(dataDir, 'drift_state.json'),
        warnOnNoAdmin = false,
        logFn = null,
        clientFactory = createMcClient,
        checkPortFn = checkTcpPort,
        crawlShopFn = crawlShop,
        syncJobsInfoFn = syncJobsInfo,
        fetchJobsStatsFn = fetchJobsStats,
        fetchJobsQuestsFn = fetchJobsQuests,
        fetchServerQuestsFn = fetchServerQuests,
        fetchRiwayatFn = fetchRiwayat,
        fetchBaltopFn = fetchBaltop,
        fetchJobsToplistFn = fetchJobsToplist,
        fetchAllJobsToplistsFn = fetchAllJobsToplists,
        discoverCommandsFn = discoverCommands,
        savePlayerStateFn = savePlayerState,
        writeJsonAtomicFn = writeJsonAtomic,
        saveShopSnapshotFn = saveShopSnapshot,
        bridgeClient: customBridgeClient = null,
        proxyPollMs = 5000,
        bridgeStatusPollMs = 15000,
        heartbeatMs = 15000,
        autoSyncTickMs = 30000,
        nowFn = () => new Date()
    } = options

    if (!config) throw new Error('createWebServer requires config')
    const webHost = config.webHost || '127.0.0.1'
    const trustedHosts = Array.isArray(config.webTrustedHosts) ? config.webTrustedHosts : []
    const trustCfHeader = Boolean(config.webTrustCf)
    const configuredPort = Number.isInteger(config.webPort) ? config.webPort : 4173
    assertLoopbackHost(webHost, allowRemote)

    const cmds = {
        shop: '/shop',
        jobs: '/jobs',
        quests: '/quests',
        riwayat: '/riwayat',
        bal: '/bal',
        baltop: '/baltop',
        ...(config?.commands || {})
    }

    const authStore = createAuthStore({
        dataDir: authDir,
        guestUsername: config.guest?.username || 'mc-esgui',
        sessionTtlHours: config.authConfig?.sessionTtlHours || 168
    })
    const bridgeClient = customBridgeClient || createBridgeClient({ config: config.bridge })
    const userOrdersPath = (userId) => path.join(authDir, 'users', String(userId), 'orders.json')
    const orderAttempts = new Map()
    const pendingBridgeRetries = new Map()
    const pendingLinks = new Map()
    const linkRateBuckets = new Map()
    const bridgeMetaPath = path.join(dataDir, 'bridge_meta.json')
    const initialBridgeMeta = readJsonSafe(bridgeMetaPath, null)
    let bridgeCapabilities = null
    let bridgeCapabilitiesAt = 0
    let bridgeOnline = false
    let bridgeApiVersion = null
    let bridgeServerStatus = null
    let bridgeServerStatusAt = 0
    let bridgeServerStatusInFlight = null
    let bridgeStatusTimer = null
    let shopEtag = typeof initialBridgeMeta?.shopEtag === 'string' && initialBridgeMeta.shopEtag.trim() ? initialBridgeMeta.shopEtag : null
    let shopCheckedAt = typeof initialBridgeMeta?.checkedAt === 'string' && initialBridgeMeta.checkedAt.trim() ? initialBridgeMeta.checkedAt : null
    let shopSections = initialBridgeMeta?.shopSections && typeof initialBridgeMeta.shopSections === 'object' && !Array.isArray(initialBridgeMeta.shopSections)
        ? initialBridgeMeta.shopSections
        : {}
    let lastBridgeLogKey = ''

    function checkLinkRate(key, maxPerMin) {
        const now = Date.now()
        const windowMs = 60_000
        if (linkRateBuckets.size > 2000) {
            for (const [k, v] of linkRateBuckets) {
                if (now - v.start >= windowMs) linkRateBuckets.delete(k)
            }
        }
        const cur = linkRateBuckets.get(key)
        if (!cur || now - cur.start >= windowMs) {
            linkRateBuckets.set(key, { start: now, count: 1 })
            return { ok: true }
        }
        if (cur.count >= maxPerMin) {
            const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - cur.start)) / 1000))
            return { ok: false, retryAfterSec }
        }
        cur.count += 1
        return { ok: true }
    }

    async function ensureBridgeCapabilities({ force = false } = {}) {
        if (!bridgeClient.isEnabled?.()) return null
        const age = Date.now() - bridgeCapabilitiesAt
        if (!force && bridgeCapabilities && age < 30_000) return bridgeCapabilities
        const h = await bridgeClient.health()
        if (h.ok) {
            bridgeCapabilities = h.capabilities || {}
            bridgeCapabilitiesAt = Date.now()
            const wasOnline = bridgeOnline
            bridgeOnline = true
            bridgeApiVersion = h.apiVersion || 1
            if (!wasOnline) broadcastPublic('public_state', getPublicStateSnapshot())
            return bridgeCapabilities
        }
        if (bridgeOnline) {
            bridgeOnline = false
            broadcastPublic('public_state', getPublicStateSnapshot())
        }
        return null
    }

    async function refreshSessionBridgeBalance(user, session, { force = false } = {}) {
        if (!user?.mcUsername || !session || (config.dataSource || 'auto') !== 'bridge') return null
        if (!bridgeClient.isEnabled?.() || typeof bridgeClient.getPlayer !== 'function') return null
        const mcSt = session.client.getState?.() || session.mcState
        if (mcSt?.status === 'online') return null
        const mcName = String(user.mcUsername).trim()
        const age = Date.now() - (session.bridgeBalanceAt || 0)
        if (!force && session.bridgeBalanceUser === mcName && age < 15_000) return session.balance
        const p = await bridgeClient.getPlayer(mcName)
        if (p?.ok && Number.isFinite(p.balance)) {
            session.balance = p.balance
            session.balanceUpdatedAt = nowFn().toISOString()
            session.bridgeBalanceAt = Date.now()
            session.bridgeBalanceUser = mcName
            session.broadcast('state', getUserStateSnapshot(user, session))
            return p.balance
        }
        return null
    }

    async function pollBridgeServerStatus({ force = false } = {}) {
        if ((config.dataSource || 'auto') !== 'bridge') return null
        if (!bridgeClient.isEnabled?.() || typeof bridgeClient.getServerStatus !== 'function') return null
        const age = Date.now() - bridgeServerStatusAt
        if (!force && bridgeServerStatus && age < 15_000) return bridgeServerStatus
        if (bridgeServerStatusInFlight) return bridgeServerStatusInFlight
        const task = (async () => {
            try {
                const res = await bridgeClient.getServerStatus()
                if (!res?.ok || !res.data || typeof res.data !== 'object') {
                    if (bridgeOnline) {
                        bridgeOnline = false
                        broadcastPublic('public_state', getPublicStateSnapshot())
                    }
                    return bridgeServerStatus
                }
                bridgeOnline = true
                const d = res.data
                const seenPlayers = new Set()
                const players = []
                for (const p of Array.isArray(d.players) ? d.players : []) {
                    const name = typeof p === 'string' ? p.trim() : String(p?.name || p?.mcUsername || p?.username || '').trim()
                    if (!name) continue
                    const low = name.toLowerCase()
                    if (seenPlayers.has(low)) continue
                    seenPlayers.add(low)
                    const pingRaw = typeof p === 'object' && p != null ? p.ping : null
                    const ping = pingRaw != null && Number.isFinite(Number(pingRaw)) ? Math.max(0, Math.round(Number(pingRaw))) : null
                    players.push({ name, ping })
                }
                const onlinePlayers = Number.isFinite(Number(d.onlineCount)) ? Math.max(0, Math.floor(Number(d.onlineCount))) : players.length
                const maxPlayers = Number.isFinite(Number(d.maxPlayers)) ? Math.max(0, Math.floor(Number(d.maxPlayers))) : null
                const tps = Number.isFinite(Number(d.tps)) ? Math.max(0, Math.min(20, Number(d.tps))) : null
                const prev = bridgeServerStatus
                bridgeServerStatus = { ok: true, tps, onlinePlayers, maxPlayers, players, updatedAt: nowFn().toISOString() }
                bridgeServerStatusAt = Date.now()
                const playerSig = players.map((p) => `${p.name}:${p.ping ?? ''}`).join(',')
                const prevSig = prev ? prev.players.map((p) => `${p.name}:${p.ping ?? ''}`).join(',') : ''
                if (!prev || prev.onlinePlayers !== onlinePlayers || prev.tps !== tps || prevSig !== playerSig) {
                    broadcastPublic('public_state', getPublicStateSnapshot())
                }
                return bridgeServerStatus
            } catch (_) {
                return bridgeServerStatus
            } finally {
                bridgeServerStatusInFlight = null
            }
        })()
        bridgeServerStatusInFlight = task
        return task
    }

    async function syncPublicFromBridge({ kinds = ['shop', 'jobs', 'quests', 'leaderboard'], force = false } = {}) {
        if (!bridgeClient.isEnabled?.()) {
            return { ok: false, reason: 'bridge-disabled', message: 'Bridge integration is not enabled.' }
        }
        const caps = await ensureBridgeCapabilities({ force: false })
        if (!caps) {
            return { ok: false, reason: 'service-unavailable', message: 'Bridge server is unavailable.' }
        }
        const requested = Array.isArray(kinds) && kinds.length > 0
            ? kinds.filter((k) => VALID_PUBLIC_SYNC_KINDS.has(k))
            : ['shop', 'jobs', 'quests', 'leaderboard']
        const dataSource = config.dataSource || 'auto'
        const results = {}

        for (const kind of requested) {
            if (kind === 'shop') {
                if (!shouldUseBridge({ dataSource, bridgeEnabled: true, capability: Boolean(caps.shopCatalog) }) || typeof bridgeClient.getShopCatalog !== 'function') {
                    results.shop = { ok: false, status: 'unsupported' }
                    continue
                }
                const res = await bridgeClient.getShopCatalog({ etag: shopEtag })
                if (!res.ok) {
                    results.shop = { ok: false, status: 'error', reason: res.reason }
                    continue
                }
                if (res.notModified) {
                    shopCheckedAt = nowFn().toISOString()
                    writeJsonAtomicFn(bridgeMetaPath, { shopEtag, shopSections, updatedAt: shopSyncedAt, checkedAt: shopCheckedAt })
                    broadcastPublic('public_state', getPublicStateSnapshot())
                    results.shop = { ok: true, status: 'not-modified', count: (datasets.shopNormalized || []).length, checkedAt: shopCheckedAt }
                    continue
                }
                const norm = normalizeBridgeShop(res.data)
                if (norm.shopNormalized.length === 0) {
                    results.shop = { ok: false, status: 'empty' }
                    continue
                }
                const prevCount = (datasets.shopNormalized || []).length
                if (!force && prevCount >= 100 && norm.shopNormalized.length < prevCount * 0.5) {
                    const msg = `Shop shrink rejected (${prevCount} -> ${norm.shopNormalized.length}); pass force=true to override.`
                    emitLog('BRIDGE-SYNC', msg)
                    results.shop = { ok: false, status: 'rejected-shrink', prevCount, count: norm.shopNormalized.length, message: msg }
                    continue
                }
                datasets.shopNormalized = norm.shopNormalized
                shopSections = norm.shopSections
                shopEtag = res.etag || shopEtag
                shopSyncedAt = norm.capturedAt || nowFn().toISOString()
                shopCheckedAt = nowFn().toISOString()
                writeJsonAtomicFn(path.join(dataDir, 'shop_normalized.json'), norm.shopNormalized)
                writeJsonAtomicFn(bridgeMetaPath, { shopEtag, shopSections, updatedAt: shopSyncedAt, checkedAt: shopCheckedAt })
                try {
                    const snapTime = Number.isFinite(Date.parse(shopSyncedAt)) ? new Date(shopSyncedAt) : nowFn()
                    saveShopSnapshotFn(historyDir, norm.shopNormalized, { now: snapTime instanceof Date ? snapTime : new Date(snapTime) })
                } catch (_) {}
                broadcastPublic('dataset_updated', { kind: 'shop' })
                broadcastPublic('public_state', getPublicStateSnapshot())
                results.shop = { ok: true, status: 'updated', count: norm.shopNormalized.length }
            } else if (kind === 'jobs') {
                if (!shouldUseBridge({ dataSource, bridgeEnabled: true, capability: Boolean(caps.jobsCatalog) }) || typeof bridgeClient.getJobsCatalog !== 'function') {
                    results.jobs = { ok: false, status: 'unsupported' }
                    continue
                }
                const res = await bridgeClient.getJobsCatalog()
                if (!res.ok) {
                    results.jobs = { ok: false, status: 'error', reason: res.reason }
                    continue
                }
                const norm = normalizeBridgeJobs(res.data)
                datasets.jobsCatalog = norm.jobsCatalog
                datasets.jobsInfo = norm.jobsInfo
                writeJsonAtomicFn(path.join(dataDir, 'jobs_catalog.json'), norm.jobsCatalog)
                writeJsonAtomicFn(path.join(dataDir, 'jobs_info_logs.json'), norm.jobsInfo)
                broadcastPublic('dataset_updated', { kind: 'jobs' })
                broadcastPublic('public_state', getPublicStateSnapshot())
                results.jobs = { ok: true, status: 'updated', count: norm.jobsCatalog.jobs_list.length }
            } else if (kind === 'quests') {
                if (!shouldUseBridge({ dataSource, bridgeEnabled: true, capability: Boolean(caps.serverQuests) }) || typeof bridgeClient.getServerQuests !== 'function') {
                    results.quests = { ok: false, status: 'unsupported' }
                    continue
                }
                const res = await bridgeClient.getServerQuests()
                if (!res.ok) {
                    results.quests = { ok: false, status: 'error', reason: res.reason }
                    continue
                }
                const norm = normalizeBridgeServerQuests(res.data)
                datasets.serverQuests = norm
                writeJsonAtomicFn(path.join(dataDir, 'server_quests_dump.json'), norm)
                broadcastPublic('dataset_updated', { kind: 'quests' })
                broadcastPublic('public_state', getPublicStateSnapshot())
                results.quests = { ok: true, status: 'updated', count: norm.quests.length }
            } else if (kind === 'leaderboard') {
                if (!shouldUseBridge({ dataSource, bridgeEnabled: true, capability: Boolean(caps.leaderboard) }) || typeof bridgeClient.getLeaderboard !== 'function') {
                    results.leaderboard = { ok: false, status: 'unsupported' }
                    continue
                }
                const res = await bridgeClient.getLeaderboard({ type: 'all', limit: 100 })
                if (!res.ok) {
                    results.leaderboard = { ok: false, status: 'error', reason: res.reason }
                    continue
                }
                const norm = normalizeBridgeLeaderboard(res.data)
                datasets.baltop = norm.baltop
                datasets.jobsToplist = norm.jobsToplist
                writeJsonAtomicFn(path.join(dataDir, 'baltop_dump.json'), norm.baltop)
                writeJsonAtomicFn(path.join(dataDir, 'jobs_toplist_dump.json'), norm.jobsToplist)
                broadcastPublic('dataset_updated', { kind: 'leaderboard' })
                broadcastPublic('public_state', getPublicStateSnapshot())
                results.leaderboard = { ok: true, status: 'updated', count: norm.baltop.entries.length }
            }
        }

        return { ok: true, results }
    }

    if (!authStore.hasAdmin() && config.authConfig?.adminPassword) {
        authStore.bootstrapAdmin({
            webUsername: config.authConfig.adminUsername || 'admin',
            password: config.authConfig.adminPassword,
            mcUsername: config.authConfig.adminMcUsername || config.username || ''
        })
    }

    let boundPort = configuredPort
    let datasets = initialData || loadLocalDatasets()
    let shopSyncedAt = loadLatestShopSnapshotTime(historyDir)
    if (!shopSyncedAt) {
        try {
            const st = fs.statSync(path.join(dataDir, 'shop_normalized.json'))
            shopSyncedAt = st.mtime.toISOString()
        } catch (_) {
            shopSyncedAt = null
        }
    }
    let proxyUp = null
    let proxyTimer = null
    let heartbeatTimer = null
    let autoSyncTimer = null
    let closed = false
    let publicSyncInFlight = false
    const autoSyncState = {
        running: false,
        currentKind: null,
        nextRunAt: null,
        lastRunAt: null,
        lastResult: null,
        lastMessage: null,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'local'
    }

    function refreshNextAutoSyncRun(from = nowFn()) {
        const cfg = authStore.getSettings().autoSync
        if (!cfg?.enabled) {
            autoSyncState.nextRunAt = null
            return null
        }
        try {
            const next = getNextCronRun(cfg.cron, from)
            autoSyncState.nextRunAt = next ? next.toISOString() : null
        } catch (_) {
            autoSyncState.nextRunAt = null
        }
        return autoSyncState.nextRunAt
    }

    function getAutoSyncSnapshot() {
        return { ...autoSyncState }
    }

    const publicSseClients = new Set()
    const userStatusSseClients = new Map()
    const sseCountByIp = new Map()
    const loginAttempts = new Map()
    const registerAttempts = new Map()

    function addUserStatusSse(userId, res) {
        if (!userId || !res) return
        res.__sseUserId = userId
        let set = userStatusSseClients.get(userId)
        if (!set) {
            set = new Set()
            userStatusSseClients.set(userId, set)
        }
        set.add(res)
    }

    function dropUserStatusSse(res) {
        const userId = res?.__sseUserId
        if (!userId) return
        const set = userStatusSseClients.get(userId)
        if (!set) return
        set.delete(res)
        if (set.size === 0) userStatusSseClients.delete(userId)
    }

    function sendUserStatusSse(userId, event, data) {
        const set = userStatusSseClients.get(userId)
        if (!set) return
        for (const res of Array.from(set)) {
            writeSse(res, event, data)
        }
    }

    function closeUserStatusSse(userId) {
        const set = userStatusSseClients.get(userId)
        if (!set) return
        for (const res of Array.from(set)) {
            try { res.end() } catch (_) {}
            dropSseClient(res)
        }
        userStatusSseClients.delete(userId)
    }

    function broadcastAdmins(event, data) {
        sessions.broadcastAdmins?.(event, data)
    }

    function dropSseClient(res) {
        dropUserStatusSse(res)
        if (!publicSseClients.delete(res)) return
        const ip = res.__sseIp
        if (ip) {
            const next = (sseCountByIp.get(ip) || 1) - 1
            if (next <= 0) sseCountByIp.delete(ip)
            else sseCountByIp.set(ip, next)
        }
    }

    function writeSse(res, event, data) {
        if (!res || res.destroyed || res.writableEnded) {
            dropSseClient(res)
            return
        }
        if ((res.writableLength || 0) > MAX_SSE_WRITABLE_BYTES) {
            dropSseClient(res)
            try { res.destroy() } catch (_) {}
            return
        }
        try {
            res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        } catch (_) {
            dropSseClient(res)
        }
    }

    function broadcastPublic(event, data) {
        for (const res of publicSseClients) {
            writeSse(res, event, data)
        }
    }

    function getPublicQuests() {
        const parsed = parseJobsQuestsWindow(datasets?.jobsQuests?.windows?.[0])
        return parsed.map(stripQuestForGuest).filter(Boolean)
    }

    function getPublicCounts() {
        const pubJobsQuests = getPublicQuests().length
        const pubServerQuests = (datasets?.serverQuests?.quests || []).length
        return {
            shop: (datasets?.shopNormalized || []).length,
            jobs: Object.keys(datasets?.jobsInfo?.jobs || {}).length,
            quests: pubJobsQuests + pubServerQuests,
            ranking: (datasets?.ranking || []).length,
            leaderboard: (datasets?.baltop?.entries || []).length
        }
    }

    function getPublicSyncedAt() {
        return {
            shop: shopSyncedAt,
            shopChecked: shopCheckedAt,
            jobs: datasets?.jobsInfo?.collected_at ?? null,
            serverQuests: datasets?.serverQuests?.captured_at ?? null,
            baltop: datasets?.baltop?.captured_at ?? null,
            jobsToplist: datasets?.jobsToplist?.captured_at ?? null
        }
    }

    function getPublicStateSnapshot() {
        const guestSt = sessions.getGuestState()
        const useBridgeStatus = guestSt.status !== 'online' && Boolean(bridgeServerStatus)
        return {
            mode: 'guest',
            user: null,
            dataSource: config.dataSource || 'auto',
            bridgeEnabled: Boolean(bridgeClient.isEnabled?.()),
            bridgeOnline: Boolean(bridgeOnline),
            bridgeApiVersion,
            guestOnline: guestSt.status === 'online',
            guestOnlinePlayers: useBridgeStatus ? bridgeServerStatus.onlinePlayers : sessions.getGuestOnlinePlayers(),
            guestOnlinePlayerList: useBridgeStatus ? bridgeServerStatus.players : sessions.getGuestOnlinePlayerList(),
            ...(bridgeServerStatus ? { serverTps: bridgeServerStatus.tps, maxPlayers: bridgeServerStatus.maxPlayers } : {}),
            proxyUp,
            registrationEnabled: authStore.getSettings().registrationEnabled,
            microsoftAuthEnabled: Boolean(config.allowMicrosoftAuth),
            syncedAt: getPublicSyncedAt(),
            counts: getPublicCounts()
        }
    }

    function getUserStateSnapshot(user, session) {
        const mcSt = session.client.getState?.() || session.mcState
        const guestSt = sessions.getGuestState()
        const useBridgeStatus = guestSt.status !== 'online' && Boolean(bridgeServerStatus)
        const baseCounts = getPublicCounts()
        const snap = {
            mode: user.role === 'admin' ? 'admin' : 'user',
            user,
            dataSource: config.dataSource || 'auto',
            bridgeEnabled: Boolean(bridgeClient.isEnabled?.()),
            bridgeOnline: Boolean(bridgeOnline),
            bridgeApiVersion,
            guestOnline: guestSt.status === 'online',
            guestOnlinePlayers: useBridgeStatus ? bridgeServerStatus.onlinePlayers : sessions.getGuestOnlinePlayers(),
            guestOnlinePlayerList: useBridgeStatus ? bridgeServerStatus.players : sessions.getGuestOnlinePlayerList(),
            ...(bridgeServerStatus ? { serverTps: bridgeServerStatus.tps, maxPlayers: bridgeServerStatus.maxPlayers } : {}),
            proxyUp,
            registrationEnabled: authStore.getSettings().registrationEnabled,
            microsoftAuthEnabled: Boolean(config.allowMicrosoftAuth),
            syncedAt: {
                ...getPublicSyncedAt(),
                jobsStats: session.jobsStats?.captured_at ?? null,
                quests: session.jobsQuests?.captured_at ?? null,
                riwayat: session.riwayat?.captured_at ?? null
            },
            mcState: { ...mcSt },
            balance: session.balance,
            balanceUpdatedAt: session.balanceUpdatedAt,
            onlinePlayers: session.onlinePlayers,
            onlinePlayerList: Array.isArray(session.onlinePlayerList) ? session.onlinePlayerList : [],
            syncRunning: session.syncRunning,
            syncKind: session.syncKind,
            lastSyncLog: session.syncLogs.length ? session.syncLogs[session.syncLogs.length - 1] : null,
            counts: {
                ...baseCounts,
                quests: (session.quests || []).length,
                riwayat: (session.riwayat?.items || []).length,
                chat: session.chatLog.length
            }
        }
        if (user.role === 'admin') {
            snap.driftWarnings = flattenDriftWarnings(datasets?.driftState)
        }
        return snap
    }

    const emitLog = (tag, msg) => {
        if (typeof logFn !== 'function') return
        logFn(formatPrettyLog(tag, msg))
    }

    let lastGuestLogKey = ''
    const sessions = createSessionManager({
        config,
        authStore,
        dataDir: authDir,
        clientFactory,
        savePlayerStateFn,
        onGuestChange: (ev) => {
            if (ev?.type === 'sync_log' && ev.line) {
                emitLog('GUEST-SYNC', ev.line.replace(/^\d{2}:\d{2}:\d{2}\s+/, ''))
            } else {
                const st = sessions.getGuestState()
                const key = `${st.status}|${st.message || ''}`
                if (key !== lastGuestLogKey) {
                    lastGuestLogKey = key
                    emitLog('GUEST', `${st.username} -> ${st.status}${st.message ? ` (${st.message})` : ''}`)
                }
            }
            broadcastPublic('public_state', getPublicStateSnapshot())
        },
        onUserStateChange: (sess) => {
            const user = authStore.getUserById(sess.userId)
            if (user && user.status === 'active') {
                sess.broadcast('state', getUserStateSnapshot(user, sess))
            }
        }
    })

    function recordPublicDrift(kind, params, extra = {}, logFn = () => {}, extraWarnings = []) {
        const result = computeCrawlDrift({ kind, ...params })
        const mergedWarnings = [...result.warnings, ...(Array.isArray(extraWarnings) ? extraWarnings.map(String).filter(Boolean) : [])]
        const finalResult = mergedWarnings.length > 0
            ? { level: 'warn', warnings: mergedWarnings }
            : result
        const persisted = saveDriftForKind(driftFilePath, kind, finalResult, extra)
        const nextDrift = { ...(datasets?.driftState || {}), ...persisted }
        datasets = { ...datasets, driftState: nextDrift }
        for (const w of finalResult.warnings) {
            logFn(/^\[(SHOP|QUESTS|RIWAYAT)-SAFETY\]/.test(w) ? w : `[DRIFT] ${w}`)
        }
    }

    async function runPublicDatasetSync({ bot, state, setBusy, logFn, kind, syncBody = {} }) {
        if (!bot || state.status !== 'online') {
            return { ok: false, status: 409, reason: 'offline', message: 'Connect bot online first before syncing.' }
        }
        if (state.busy || publicSyncInFlight) {
            return { ok: false, status: 409, reason: 'busy', message: 'Another sync is already running.' }
        }
        publicSyncInFlight = true
        setBusy(true, kind)
        let succeeded = false
        let errorMessage = null

        const work = (async () => {
            try {
                if (kind === 'shop') {
                    logFn(`Starting ${cmds.shop} full crawl...`)
                    const prevCount = (datasets?.shopNormalized || []).length
                    const prevSections = datasets?.driftState?.shop?.sections || []
                    const { catalog, normalized, prevSnapshot, sectionsDiscovered = [], safetyBlocks = [], partialWarnings = [] } = await crawlShopFn(bot, {
                        onProgress: logFn,
                        onBalance: () => {},
                        shopCmd: cmds.shop,
                        previousCatalog: datasets?.shopCatalog || []
                    })
                    const ranking = rankActivities(normalized, datasets.jobsInfo)
                    writeJsonAtomicFn(path.join(dataDir, 'activity_ranking.json'), ranking)
                    datasets = {
                        ...datasets,
                        shopCatalog: catalog,
                        shopNormalized: normalized,
                        shopHistoryPrev: prevSnapshot ?? null,
                        ranking
                    }
                    shopSyncedAt = loadLatestShopSnapshotTime(historyDir) || new Date().toISOString()
                    recordPublicDrift(
                        'shop',
                        { prevCount, nextCount: normalized.length, unparsedCount: 0, prevSections, nextSections: sectionsDiscovered },
                        sectionsDiscovered.length > 0 ? { sections: sectionsDiscovered } : (prevSections.length > 0 ? { sections: prevSections } : {}),
                        logFn,
                        [...safetyBlocks, ...partialWarnings]
                    )
                    broadcastPublic('dataset_updated', { kind: 'shop' })
                    broadcastPublic('public_state', getPublicStateSnapshot())
                } else if (kind === 'jobs') {
                    logFn(`Starting ${cmds.jobs} browse + info sync...`)
                    const prevCount = Object.keys(datasets?.jobsInfo?.jobs || {}).length
                    const { jobsCatalog, jobsInfo } = await syncJobsInfoFn(bot, { onProgress: logFn, jobsCmd: cmds.jobs })
                    const ranking = rankActivities(datasets.shopNormalized, jobsInfo)
                    writeJsonAtomicFn(path.join(dataDir, 'activity_ranking.json'), ranking)
                    datasets = { ...datasets, jobsCatalog, jobsInfo, ranking }
                    recordPublicDrift('jobs', { prevCount, nextCount: Object.keys(jobsInfo.jobs || {}).length, unparsedCount: 0 }, {}, logFn)
                    broadcastPublic('dataset_updated', { kind: 'jobs' })
                    broadcastPublic('public_state', getPublicStateSnapshot())
                } else if (kind === 'quests') {
                    logFn(`Refreshing public ${cmds.quests} & ${cmds.jobs} quests...`)
                    try {
                        const jq = await fetchJobsQuestsFn(bot, {
                            jobsCmd: cmds.jobs,
                            filePath: path.join(dataDir, 'jobs_quests_dump.json')
                        })
                        if (jq?.raw) {
                            datasets = { ...datasets, jobsQuests: jq.raw }
                        }
                    } catch (jqErr) {
                        logFn(`[JOBS-QUESTS] ${jqErr.message}`)
                    }
                    const prevServerCount = (datasets?.serverQuests?.quests || []).length
                    let nextServerCount = prevServerCount
                    let serverUnparsed = 0
                    let serverSafetyBlocks = []
                    const sq = await fetchServerQuestsFn(bot, { cmd: cmds.quests, onProgress: logFn })
                    if (sq) {
                        if (Array.isArray(sq.safetyBlocks)) serverSafetyBlocks = sq.safetyBlocks
                        if (sq.quests?.length > 0) {
                            datasets = { ...datasets, serverQuests: sq }
                            nextServerCount = sq.quests.length
                            serverUnparsed = sq.unparsedCount || 0
                        } else if (prevServerCount >= 4) {
                            nextServerCount = 0
                            logFn('[SERVER-QUESTS] Returned 0 quests; keeping existing data/ file.')
                        }
                    }
                    recordPublicDrift('serverQuests', { prevCount: prevServerCount, nextCount: nextServerCount, unparsedCount: serverUnparsed }, {}, logFn, serverSafetyBlocks)
                    broadcastPublic('dataset_updated', { kind: 'quests' })
                    broadcastPublic('public_state', getPublicStateSnapshot())
                } else if (kind === 'leaderboard') {
                    const hasSingleJob = typeof syncBody?.job === 'string' && !syncBody?.all
                    const targetJob = hasSingleJob ? syncBody.job.trim().toLowerCase() : ''
                    const fetchAll = Boolean(syncBody?.all) || !hasSingleJob
                    logFn(`Refreshing ${cmds.baltop} & ${cmds.jobs} ${fetchAll ? 'gtop + all jobs' : (targetJob ? `top ${targetJob}` : 'gtop')}...`)
                    let baltop = datasets.baltop
                    let jobsToplist = normalizeJobsToplistStore(datasets.jobsToplist)
                    let gotAny = false
                    try {
                        baltop = await fetchBaltopFn(bot, { cmd: cmds.baltop, onProgress: logFn })
                        gotAny = true
                    } catch (err) {
                        logFn(`[BALTOP] ${err.message}`)
                    }
                    try {
                        if (fetchAll) {
                            const jobNames = Object.keys(datasets?.jobsInfo?.jobs || {})
                            const resAll = await fetchAllJobsToplistsFn(bot, {
                                jobsCmd: cmds.jobs,
                                jobNames,
                                onProgress: logFn
                            })
                            jobsToplist = normalizeJobsToplistStore(resAll)
                        } else {
                            const resOne = await fetchJobsToplistFn(bot, {
                                jobsCmd: cmds.jobs,
                                job: targetJob || null,
                                onProgress: logFn
                            })
                            const normOne = normalizeJobsToplistStore(resOne)
                            jobsToplist = {
                                ...normOne,
                                byJob: { ...jobsToplist.byJob, ...normOne.byJob }
                            }
                        }
                        gotAny = true
                    } catch (err) {
                        logFn(`[JTOP] ${err.message}`)
                    }
                    if (!gotAny) {
                        throw new Error('Leaderboard sync returned no data.')
                    }
                    datasets = { ...datasets, baltop, jobsToplist }
                    broadcastPublic('dataset_updated', { kind: 'leaderboard' })
                    broadcastPublic('public_state', getPublicStateSnapshot())
                }
                succeeded = true
            } catch (err) {
                errorMessage = err?.message || String(err)
                logFn(`[ERROR] ${errorMessage}`)
                if (kind === 'shop' && Array.isArray(err?.safetyBlocks) && err.safetyBlocks.length > 0) {
                    const prevCount = (datasets?.shopNormalized || []).length
                    const prevSections = datasets?.driftState?.shop?.sections || []
                    recordPublicDrift(
                        'shop',
                        { prevCount, nextCount: prevCount, unparsedCount: 0, prevSections, nextSections: prevSections },
                        prevSections.length > 0 ? { sections: prevSections } : {},
                        logFn,
                        err.safetyBlocks
                    )
                }
            } finally {
                publicSyncInFlight = false
                setBusy(false, null)
            }
            return { ok: succeeded, error: errorMessage }
        })()

        void work
        return { ok: true, status: 202, kind, done: work }
    }

    async function runScheduledAutoSync(trigger = 'cron') {
        if (autoSyncState.running) {
            return { ok: false, status: 409, reason: 'busy', message: 'Auto-sync is already running.' }
        }
        const cfg = authStore.getSettings().autoSync
        const kinds = Array.isArray(cfg?.kinds) ? cfg.kinds.filter((k) => VALID_PUBLIC_SYNC_KINDS.has(k)) : []
        const nowIso = () => {
            const d = nowFn()
            return (d instanceof Date ? d : new Date(d)).toISOString()
        }
        if (kinds.length === 0) {
            autoSyncState.lastRunAt = nowIso()
            autoSyncState.lastResult = 'skipped-empty'
            autoSyncState.lastMessage = 'No datasets selected for auto-sync.'
            refreshNextAutoSyncRun(nowFn())
            return { ok: false, status: 400, reason: 'empty', message: autoSyncState.lastMessage }
        }
        const bridgeOnly = (config.dataSource || 'auto') === 'bridge' && bridgeClient.isEnabled?.()
        if (bridgeOnly) {
            autoSyncState.running = true
            autoSyncState.currentKind = kinds[0]
            refreshNextAutoSyncRun(nowFn())

            const work = (async () => {
                const okKinds = []
                const failedKinds = []
                try {
                    emitLog('AUTO-SYNC', `starting bridge (${trigger}): ${kinds.join(', ')}`)
                    const bRes = await syncPublicFromBridge({ kinds })
                    if (!bRes?.ok) {
                        failedKinds.push(bRes?.reason || 'unavailable')
                    } else {
                        for (const kind of kinds) {
                            const r = bRes.results?.[kind]
                            if (r?.ok) okKinds.push(kind)
                            else failedKinds.push(`${kind}:${r?.status || r?.reason || 'error'}`)
                        }
                    }
                    autoSyncState.lastRunAt = nowIso()
                    if (failedKinds.length === 0) {
                        autoSyncState.lastResult = 'ok'
                        autoSyncState.lastMessage = `Synced (bridge): ${okKinds.join(', ')}`
                    } else if (okKinds.length > 0) {
                        autoSyncState.lastResult = 'partial'
                        autoSyncState.lastMessage = `OK: ${okKinds.join(', ')}; Failed: ${failedKinds.join(', ')}`
                    } else {
                        autoSyncState.lastResult = 'error'
                        autoSyncState.lastMessage = `Failed: ${failedKinds.join(', ')}`
                    }
                    emitLog('AUTO-SYNC', `${autoSyncState.lastResult} (${autoSyncState.lastMessage})`)
                } finally {
                    autoSyncState.running = false
                    autoSyncState.currentKind = null
                    refreshNextAutoSyncRun(nowFn())
                }
            })()

            void work
            return { ok: true, status: 202, kinds }
        }

        const guestState = sessions.getGuestState()
        const guestBot = sessions.getGuestBot()
        if (!guestBot || guestState.status !== 'online') {
            autoSyncState.lastRunAt = nowIso()
            autoSyncState.lastResult = 'skipped-offline'
            autoSyncState.lastMessage = 'Guest bot is offline.'
            emitLog('AUTO-SYNC', `skipped (${trigger}): guest bot offline`)
            refreshNextAutoSyncRun(nowFn())
            return { ok: false, status: 409, reason: 'offline', message: autoSyncState.lastMessage }
        }
        if (guestState.busy || publicSyncInFlight) {
            autoSyncState.lastRunAt = nowIso()
            autoSyncState.lastResult = 'skipped-busy'
            autoSyncState.lastMessage = 'Another sync is already running.'
            emitLog('AUTO-SYNC', `skipped (${trigger}): busy`)
            refreshNextAutoSyncRun(nowFn())
            return { ok: false, status: 409, reason: 'busy', message: autoSyncState.lastMessage }
        }

        autoSyncState.running = true
        autoSyncState.currentKind = kinds[0]
        refreshNextAutoSyncRun(nowFn())

        const work = (async () => {
            const okKinds = []
            const failedKinds = []
            try {
                emitLog('AUTO-SYNC', `starting (${trigger}): ${kinds.join(', ')}`)
                sessions.appendGuestLog(`[AUTO-SYNC] Starting (${trigger}): ${kinds.join(', ')}`)
                for (const kind of kinds) {
                    if (closed) break
                    const curState = sessions.getGuestState()
                    const curBot = sessions.getGuestBot()
                    if (!curBot || curState.status !== 'online') {
                        failedKinds.push(`${kind}:offline`)
                        break
                    }
                    autoSyncState.currentKind = kind
                    const res = await runPublicDatasetSync({
                        bot: curBot,
                        state: curState,
                        setBusy: (running, k) => sessions.setGuestSyncInfo(running, k),
                        logFn: sessions.appendGuestLog,
                        kind,
                        syncBody: {}
                    })
                    if (!res.ok) {
                        failedKinds.push(`${kind}:${res.reason || 'failed'}`)
                        continue
                    }
                    const outcome = await res.done
                    if (outcome?.ok) okKinds.push(kind)
                    else failedKinds.push(`${kind}:${outcome?.error || 'error'}`)
                }
                autoSyncState.lastRunAt = nowIso()
                if (failedKinds.length === 0) {
                    autoSyncState.lastResult = 'ok'
                    autoSyncState.lastMessage = `Synced: ${okKinds.join(', ')}`
                } else if (okKinds.length > 0) {
                    autoSyncState.lastResult = 'partial'
                    autoSyncState.lastMessage = `OK: ${okKinds.join(', ')}; Failed: ${failedKinds.join(', ')}`
                } else {
                    autoSyncState.lastResult = 'error'
                    autoSyncState.lastMessage = `Failed: ${failedKinds.join(', ')}`
                }
                emitLog('AUTO-SYNC', `${autoSyncState.lastResult} (${autoSyncState.lastMessage})`)
                sessions.appendGuestLog(`[AUTO-SYNC] ${autoSyncState.lastResult}: ${autoSyncState.lastMessage}`)
            } finally {
                autoSyncState.running = false
                autoSyncState.currentKind = null
                refreshNextAutoSyncRun(nowFn())
            }
        })()

        void work
        return { ok: true, status: 202, kinds }
    }

    async function runUserSync(user, session, kind, syncBody = {}) {
        const bot = session.client.getBot?.()
        const curState = session.client.getState?.() || session.mcState
        if (!bot || curState.status !== 'online') {
            return { ok: false, status: 409, reason: 'offline', message: 'Connect online first before syncing.' }
        }
        if (session.syncRunning || curState.busy) {
            return { ok: false, status: 409, reason: 'busy', message: 'Another sync is already running.' }
        }
        if ((kind === 'shop' || kind === 'leaderboard') && user.role !== 'admin') {
            return { ok: false, status: 403, reason: 'admin-only', message: 'Public shop and leaderboard sync require admin role.' }
        }

        if (kind === 'shop' || kind === 'leaderboard') {
            return runPublicDatasetSync({
                bot,
                state: curState,
                setBusy: (running, k) => {
                    session.syncRunning = running
                    session.syncKind = k
                    session.client.setBusy?.(running)
                    session.broadcast('state', getUserStateSnapshot(user, session))
                },
                logFn: session.appendSyncLog,
                kind,
                syncBody
            })
        }

        const isPublicJobs = kind === 'jobs' && user.role === 'admin' && syncBody?.includePublic !== false
        const isPublicQuests = kind === 'quests' && user.role === 'admin' && syncBody?.includePublic !== false
        if ((isPublicJobs || isPublicQuests) && publicSyncInFlight) {
            return { ok: false, status: 409, reason: 'busy', message: 'Another public dataset sync is already running.' }
        }

        let ownsPublicLock = false
        if (isPublicJobs || isPublicQuests) {
            publicSyncInFlight = true
            ownsPublicLock = true
        }

        session.syncRunning = true
        session.syncKind = kind
        session.client.setBusy?.(true)
        session.broadcast('state', getUserStateSnapshot(user, session))

        const work = (async () => {
            try {
                if (kind === 'jobs') {
                    if (isPublicJobs) {
                        session.appendSyncLog(`Starting ${cmds.jobs} browse + info + stats sync...`)
                        const prevCount = Object.keys(datasets?.jobsInfo?.jobs || {}).length
                        const { jobsCatalog, jobsInfo } = await syncJobsInfoFn(bot, { onProgress: session.appendSyncLog, jobsCmd: cmds.jobs })
                        const ranking = rankActivities(datasets.shopNormalized, jobsInfo)
                        writeJsonAtomicFn(path.join(dataDir, 'activity_ranking.json'), ranking)
                        datasets = { ...datasets, jobsCatalog, jobsInfo, ranking }
                        recordPublicDrift('jobs', { prevCount, nextCount: Object.keys(jobsInfo.jobs || {}).length, unparsedCount: 0 }, {}, session.appendSyncLog)
                        broadcastPublic('dataset_updated', { kind: 'jobs' })
                    broadcastPublic('public_state', getPublicStateSnapshot())
                    } else {
                        session.appendSyncLog(`Starting personal ${cmds.jobs} stats sync...`)
                    }
                    if (!session.removed && authStore.getUserById(user.id)) {
                        try {
                            const jobsStats = await fetchJobsStatsFn(bot, {
                                onProgress: session.appendSyncLog,
                                jobsCmd: cmds.jobs,
                                filePath: path.join(session.dataDir, 'jobs_stats_dump.json')
                            })
                            if (!session.removed) session.jobsStats = jobsStats
                        } catch (statsErr) {
                            session.appendSyncLog(`[JOBS-STATS] ${statsErr.message}`)
                        }
                        if (!isPublicJobs && !session.removed) {
                            session.broadcast('dataset_updated', { kind: 'jobs' })
                        }
                    }
                } else if (kind === 'quests') {
                    session.appendSyncLog(`Refreshing personal ${cmds.jobs} quests...`)
                    const { raw, quests: parsed } = await fetchJobsQuestsFn(bot, {
                        jobsCmd: cmds.jobs,
                        filePath: path.join(session.dataDir, 'jobs_quests_dump.json')
                    })
                    if (!session.removed && authStore.getUserById(user.id)) {
                        session.jobsQuests = raw
                        session.quests = parsed
                    }
                    if (isPublicQuests) {
                        const prevServerCount = (datasets?.serverQuests?.quests || []).length
                        let nextServerCount = prevServerCount
                        let serverUnparsed = 0
                        let serverSafetyBlocks = []
                        try {
                            const sq = await fetchServerQuestsFn(bot, { cmd: cmds.quests, onProgress: session.appendSyncLog })
                            if (sq) {
                                if (Array.isArray(sq.safetyBlocks)) serverSafetyBlocks = sq.safetyBlocks
                                if (sq.quests?.length > 0) {
                                    datasets = { ...datasets, serverQuests: sq }
                                    nextServerCount = sq.quests.length
                                    serverUnparsed = sq.unparsedCount || 0
                                } else if (prevServerCount >= 4) {
                                    nextServerCount = 0
                                    session.appendSyncLog('[SERVER-QUESTS] Returned 0 quests; keeping existing data/ file.')
                                }
                            }
                        } catch (sqErr) {
                            session.appendSyncLog(`[SERVER-QUESTS] ${sqErr.message}`)
                        }
                        recordPublicDrift('serverQuests', { prevCount: prevServerCount, nextCount: nextServerCount, unparsedCount: serverUnparsed }, {}, session.appendSyncLog, serverSafetyBlocks)
                        broadcastPublic('dataset_updated', { kind: 'quests' })
                    broadcastPublic('public_state', getPublicStateSnapshot())
                    } else if (!session.removed) {
                        session.broadcast('dataset_updated', { kind: 'quests' })
                    }
                    session.appendSyncLog(`[QUESTS] Loaded ${parsed.length} job quests.`)
                } else if (kind === 'riwayat') {
                    session.appendSyncLog(`Refreshing ${cmds.riwayat}...`)
                    const prevCount = (session.riwayat?.items || []).length
                    const payload = await fetchRiwayatFn(bot, {
                        cmd: cmds.riwayat,
                        onProgress: session.appendSyncLog,
                        filePath: path.join(session.dataDir, 'riwayat_dump.json')
                    })
                    if (!session.removed && authStore.getUserById(user.id)) {
                        session.riwayat = payload
                        const drift = computeCrawlDrift({
                            kind: 'riwayat',
                            prevCount,
                            nextCount: (payload.items || []).length,
                            unparsedCount: payload.unparsedCount || 0
                        })
                        session.driftWarnings = drift.warnings.map((message) => ({ kind: 'riwayat', level: 'warn', message }))
                        for (const w of drift.warnings) session.appendSyncLog(`[DRIFT] ${w}`)
                        if (user.role === 'admin') {
                            recordPublicDrift('riwayat', { prevCount, nextCount: (payload.items || []).length, unparsedCount: payload.unparsedCount || 0 }, {}, () => {})
                        }
                        session.broadcast('dataset_updated', { kind: 'riwayat' })
                    }
                }
            } catch (err) {
                session.appendSyncLog(`[ERROR] ${err?.message || String(err)}`)
            } finally {
                if (ownsPublicLock) publicSyncInFlight = false
                session.syncRunning = false
                session.syncKind = null
                session.client.setBusy?.(false)
                if (!session.removed && authStore.getUserById(user.id)) {
                    session.broadcast('state', getUserStateSnapshot(user, session))
                    try { session.client.refreshBalance?.() } catch (_) {}
                }
            }
        })()

        void work
        return { ok: true, status: 202, kind }
    }

    function pruneBucket(map, now) {
        for (const [k, v] of map.entries()) {
            if (!v || now >= v.resetAt) map.delete(k)
        }
        if (map.size > MAX_RATE_BUCKETS) {
            const firstKey = map.keys().next().value
            if (firstKey !== undefined) map.delete(firstKey)
        }
    }

    function checkBucket(map, ip, max) {
        const now = Date.now()
        pruneBucket(map, now)
        const rec = map.get(ip)
        if (!rec || now >= rec.resetAt) return { ok: true }
        if (rec.count >= max) {
            return { ok: false, retryAfterSec: Math.ceil((rec.resetAt - now) / 1000) }
        }
        return { ok: true }
    }

    function recordBucket(map, ip, windowMs) {
        const now = Date.now()
        pruneBucket(map, now)
        const rec = map.get(ip)
        if (!rec || now >= rec.resetAt) {
            map.set(ip, { count: 1, resetAt: now + windowMs })
            return
        }
        rec.count += 1
    }

    const checkRateLimit = (ip) => checkBucket(loginAttempts, ip, RATE_LIMIT_MAX)
    const recordLoginFailure = (ip) => recordBucket(loginAttempts, ip, RATE_LIMIT_WINDOW_MS)
    const checkRegisterLimit = (ip) => checkBucket(registerAttempts, ip, REGISTER_LIMIT_MAX)
    const recordRegisterAttempt = (ip) => recordBucket(registerAttempts, ip, REGISTER_LIMIT_WINDOW_MS)

    function getAuthUser(req) {
        const cookies = parseCookies(req.headers.cookie)
        const token = cookies[SESSION_COOKIE]
        if (!token) return { user: null, token: null }
        const user = authStore.getSessionUser(token)
        return { user, token }
    }

    function getActiveJobsForUser(user) {
        if (!user || user.status !== 'active') return null
        const sess = sessions.getUserSession(user)
        return Object.keys(sess?.jobsStats?.stats || {})
    }

    function requireAuth(auth, res) {
        if (!auth.user) {
            sendJson(res, 401, { ok: false, reason: 'auth-required', message: 'Authentication required.' })
            return false
        }
        return true
    }

    function requireActiveUser(auth, res) {
        if (!requireAuth(auth, res)) return false
        if (auth.user.status !== 'active') {
            sendJson(res, 403, { ok: false, reason: `account-${auth.user.status}`, message: `Account status is ${auth.user.status}. Wait for admin approval.` })
            return false
        }
        return true
    }

    function requireAdmin(auth, res) {
        if (!requireActiveUser(auth, res)) return false
        if (auth.user.role !== 'admin') {
            sendJson(res, 403, { ok: false, reason: 'admin-required', message: 'Admin privileges required.' })
            return false
        }
        return true
    }

    async function pollProxyOnce() {
        if (!config.proxyCheck || closed) return
        try {
            const up = Boolean(await checkPortFn(config.host, config.port, 1000))
            if (closed) return
            if (up !== proxyUp) {
                proxyUp = up
                emitLog('PROXY', `${config.host}:${config.port} -> ${up ? 'UP' : 'DOWN'}`)
                broadcastPublic('public_state', getPublicStateSnapshot())
            }
        } catch (_) {
            if (closed) return
            if (proxyUp !== false) {
                proxyUp = false
                emitLog('PROXY', `${config.host}:${config.port} -> DOWN`)
                broadcastPublic('public_state', getPublicStateSnapshot())
            }
        }
    }

    const server = http.createServer(async (req, res) => {
        try {
            const rawUrl = req.url || '/'
            const rawPathname = getRequestPathname(rawUrl)
            const url = new URL(rawUrl, `http://${formatUrlHost(webHost)}:${boundPort || 80}`)
            const pathname = url.pathname

            if (pathname.startsWith('/api/')) {
                const reqStart = Date.now()
                if (typeof logFn === 'function' && pathname !== '/api/events') {
                    res.once('finish', () => {
                        const ms = Date.now() - reqStart
                        if (res.statusCode >= 400 || req.method !== 'GET') {
                            emitLog('HTTP', `${req.method} ${pathname} -> ${res.statusCode} (${ms}ms)`)
                        }
                    })
                }
                if (!isAllowedHost(req.headers.host, { webHost, port: boundPort, allowRemote, trustedHosts })) {
                    emitLog('REJECT', `forbidden-host host="${req.headers.host || ''}" ${req.method} ${pathname}`)
                    sendJson(res, 403, { ok: false, reason: 'forbidden-host', message: 'Host header rejected.' })
                    return
                }

                if (req.method === 'POST' || req.method === 'PATCH' || req.method === 'DELETE') {
                    if (!isAllowedOrigin(req.headers.origin, { webHost, port: boundPort, dev, allowRemote, trustedHosts })) {
                        emitLog('REJECT', `forbidden-origin origin="${req.headers.origin || ''}" host="${req.headers.host || ''}" ${req.method} ${pathname}`)
                        sendJson(res, 403, { ok: false, reason: 'forbidden-origin', message: 'Origin header rejected.' })
                        return
                    }
                }

                const auth = getAuthUser(req)
                const isActive = Boolean(auth.user && auth.user.status === 'active')
                const activeSession = isActive ? sessions.getUserSession(auth.user) : null

                // --- SSE (isolated per channel) ---
                if (req.method === 'GET' && pathname === '/api/events') {
                    const clientIp = resolveClientIp(req, { trustedHosts, trustCfHeader })
                    const curIpCount = sseCountByIp.get(clientIp) || 0
                    if (publicSseClients.size >= MAX_SSE_CLIENTS || curIpCount >= MAX_SSE_PER_IP) {
                        sendJson(res, 429, { ok: false, reason: 'too-many-connections', message: 'Too many event stream connections.' })
                        return
                    }
                    res.__sseIp = clientIp
                    sseCountByIp.set(clientIp, curIpCount + 1)
                    res.writeHead(200, {
                        'Content-Type': 'text/event-stream',
                        'Cache-Control': 'no-cache, no-transform',
                        'Connection': 'keep-alive',
                        'X-Accel-Buffering': 'no',
                        ...SECURITY_HEADERS
                    })
                    res.flushHeaders?.()
                    const roleTag = activeSession ? auth.user.role : (auth.user ? auth.user.status : 'guest')
                    emitLog('SSE', `open (${roleTag}, clients=${publicSseClients.size + 1})`)
                    let sseDropped = false
                    if (activeSession) {
                        const tokenHash = auth.token ? hashSessionToken(auth.token) : ''
                        activeSession.sseClients.add(res)
                        if (tokenHash) activeSession.sseTokens.set(res, tokenHash)
                        publicSseClients.add(res)
                        writeSse(res, 'state', getUserStateSnapshot(auth.user, activeSession))
                        const onDrop = () => {
                            if (sseDropped) return
                            sseDropped = true
                            activeSession.sseClients.delete(res)
                            activeSession.sseTokens.delete(res)
                            dropSseClient(res)
                            emitLog('SSE', `close (${roleTag}, clients=${publicSseClients.size})`)
                        }
                        req.on('close', onDrop)
                        res.on('close', onDrop)
                        res.on('error', onDrop)
                    } else {
                        publicSseClients.add(res)
                        const initialSnap = getPublicStateSnapshot()
                        if (auth.user) {
                            initialSnap.mode = auth.user.status || 'pending'
                            initialSnap.user = auth.user
                            addUserStatusSse(auth.user.id, res)
                        }
                        writeSse(res, 'state', initialSnap)
                        const onDrop = () => {
                            if (sseDropped) return
                            sseDropped = true
                            dropSseClient(res)
                            emitLog('SSE', `close (${roleTag}, clients=${publicSseClients.size})`)
                        }
                        req.on('close', onDrop)
                        res.on('close', onDrop)
                        res.on('error', onDrop)
                    }
                    return
                }

                // --- Public GET endpoints ---
                if (req.method === 'GET' && pathname === '/api/state') {
                    if (activeSession) {
                        if ((config.dataSource || 'auto') === 'bridge') {
                            await refreshSessionBridgeBalance(auth.user, activeSession)
                        }
                        sendJson(res, 200, getUserStateSnapshot(auth.user, activeSession))
                    } else {
                        const base = getPublicStateSnapshot()
                        if (auth.user) {
                            base.mode = auth.user.status || 'pending'
                            base.user = auth.user
                        }
                        sendJson(res, 200, base)
                    }
                    return
                }
                if (req.method === 'GET' && pathname === '/api/auth/me') {
                    sendJson(res, 200, {
                        user: auth.user,
                        registrationEnabled: authStore.getSettings().registrationEnabled
                    })
                    return
                }
                if (req.method === 'GET' && pathname === '/api/shop') {
                    const payload = enrichShopItems({
                        shopNormalized: datasets.shopNormalized || [],
                        shopCatalog: datasets.shopCatalog || [],
                        shopHistoryPrev: datasets.shopHistoryPrev || null,
                        query: url.searchParams.get('q') || '',
                        filter: url.searchParams.get('filter') || 'all',
                        sort: url.searchParams.get('sort') || '',
                        dir: url.searchParams.get('dir') || 'asc'
                    })
                    sendJson(res, 200, { ...payload, sections: shopSections, lastSyncedAt: shopSyncedAt })
                    return
                }
                if (req.method === 'GET' && pathname === '/api/shop/history') {
                    const key = url.searchParams.get('key') || ''
                    if (!key.trim()) {
                        sendJson(res, 400, { ok: false, reason: 'missing-key', message: 'Query parameter "key" is required.' })
                        return
                    }
                    const points = loadItemPriceSeries(historyDir, key, 30)
                    sendJson(res, 200, { key, points })
                    return
                }
                if (req.method === 'GET' && pathname === '/api/jobs') {
                    let activeJobs = getActiveJobsForUser(auth.user)
                    let jobsStats = activeSession ? (activeSession.jobsStats || EMPTY_JOBS_STATS) : null
                    if (isActive && auth.user?.mcUsername && typeof bridgeClient.getPlayerJobs === 'function') {
                        const caps = await ensureBridgeCapabilities()
                        if (shouldUseBridge({ dataSource: config.dataSource || 'auto', bridgeEnabled: bridgeClient.isEnabled?.(), capability: Boolean(caps?.playerJobs) })) {
                            const pjRes = await bridgeClient.getPlayerJobs(auth.user.mcUsername)
                            if (pjRes.ok) {
                                const norm = normalizeBridgePlayerJobs(pjRes.data)
                                jobsStats = norm
                                activeJobs = Object.keys(norm.stats)
                                if (activeSession) activeSession.jobsStats = norm
                            }
                        }
                    }
                    sendJson(res, 200, {
                        jobsCatalog: datasets.jobsCatalog || { jobs_list: [], job_details: [], chat_logs: [] },
                        jobsInfo: buildJobsInfoView(datasets.jobsInfo, activeJobs),
                        jobsStats
                    })
                    return
                }
                if (req.method === 'GET' && pathname === '/api/quests') {
                    let sourceQuests = activeSession ? (activeSession.quests || []) : getPublicQuests()
                    let rawQuests = activeSession
                        ? (activeSession.jobsQuests || { captured_at: null, chat: [], windows: [] })
                        : { captured_at: datasets?.jobsQuests?.captured_at ?? null, chat: [], windows: [] }
                    let publicCatalog = !activeSession
                    if (isActive && auth.user?.mcUsername && typeof bridgeClient.getPlayerQuests === 'function') {
                        const caps = await ensureBridgeCapabilities()
                        if (shouldUseBridge({ dataSource: config.dataSource || 'auto', bridgeEnabled: bridgeClient.isEnabled?.(), capability: Boolean(caps?.playerQuests) })) {
                            const pqRes = await bridgeClient.getPlayerQuests(auth.user.mcUsername)
                            if (pqRes.ok) {
                                const norm = normalizeBridgePlayerQuests(pqRes.data)
                                sourceQuests = norm.quests
                                rawQuests = norm.raw
                                publicCatalog = false
                                if (activeSession) {
                                    activeSession.quests = norm.quests
                                    activeSession.jobsQuests = norm.raw
                                }
                            }
                        }
                    }
                    const evaluated = evaluateQuests(
                        sourceQuests,
                        datasets.shopNormalized || [],
                        datasets.jobsInfo || { jobs: {} }
                    )
                    sendJson(res, 200, {
                        quests: evaluated,
                        publicCatalog,
                        raw: rawQuests,
                        serverQuests: datasets.serverQuests || { captured_at: null, categories: [], quests: [], unparsedCount: 0 }
                    })
                    return
                }
                if (req.method === 'GET' && pathname === '/api/leaderboard') {
                    sendJson(res, 200, {
                        baltop: datasets.baltop || { captured_at: null, serverTotal: null, entries: [] },
                        jobsToplist: normalizeJobsToplistStore(datasets.jobsToplist)
                    })
                    return
                }
                if (req.method === 'GET' && pathname === '/api/rank') {
                    const activeOnly = isActive && parseBoolParam(url.searchParams.get('activeOnly'), false)
                    const sort = url.searchParams.get('sort') || ''
                    const dir = url.searchParams.get('dir') === 'asc' ? 'asc' : 'desc'
                    const activeJobs = getActiveJobsForUser(auth.user) || []
                    const allRows = rankActivities(datasets.shopNormalized || [], datasets.jobsInfo || { jobs: {} }, { activeJobs })
                    const filtered = activeOnly ? allRows.filter((r) => r.active) : allRows
                    const items = sort ? sortRows(filtered, { key: sort, dir }) : filtered
                    sendJson(res, 200, {
                        items,
                        total: items.length,
                        lastSyncedAt: {
                            shop: shopSyncedAt,
                            jobs: datasets?.jobsInfo?.collected_at ?? null
                        }
                    })
                    return
                }
                if (req.method === 'GET' && pathname === '/api/arbitrage') {
                    const includeJobs = parseBoolParam(url.searchParams.get('includeJobs'), true)
                    const activeOnly = isActive && parseBoolParam(url.searchParams.get('activeOnly'), false)
                    const rawSource = String(url.searchParams.get('source') || 'all').toLowerCase()
                    const source = rawSource === 'curated' || rawSource === 'auto' ? rawSource : 'all'
                    const sort = url.searchParams.get('sort') || ''
                    const dir = url.searchParams.get('dir') === 'asc' ? 'asc' : 'desc'
                    const activeJobs = getActiveJobsForUser(auth.user) || []
                    const expanded = buildExpandedRecipes(datasets.shopNormalized || [], datasets.recipes || [])
                    const selectedRecipes = source === 'all'
                        ? expanded.recipes
                        : expanded.recipes.filter((r) => r.source === source)
                    const rows = findArbitrage(datasets.shopNormalized || [], selectedRecipes, {
                        jobsInfo: datasets.jobsInfo || null,
                        includeJobs,
                        activeJobsOnly: activeOnly,
                        activeJobs
                    })
                    const items = sort ? sortRows(rows, { key: sort, dir }) : rows
                    sendJson(res, 200, {
                        items,
                        total: items.length,
                        recipeStats: {
                            curated: expanded.curatedCount,
                            auto: expanded.autoCount,
                            total: expanded.recipes.length
                        },
                        lastSyncedAt: {
                            shop: shopSyncedAt,
                            jobs: datasets?.jobsInfo?.collected_at ?? null
                        }
                    })
                    return
                }

                // --- Active-user personal GET endpoints ---
                if (req.method === 'GET' && pathname === '/api/me/state') {
                    if (!requireActiveUser(auth, res)) return
                    if ((config.dataSource || 'auto') === 'bridge') {
                        await refreshSessionBridgeBalance(auth.user, activeSession)
                    }
                    sendJson(res, 200, getUserStateSnapshot(auth.user, activeSession))
                    return
                }
                if (req.method === 'GET' && pathname === '/api/me/inventory') {
                    if (!requireActiveUser(auth, res)) return
                    let source = 'none'
                    let online = false
                    let freeSlots = null
                    let rawItems = []
                    let note = ''

                    if (bridgeClient.isEnabled?.() && auth.user?.mcUsername && typeof bridgeClient.getPlayerInventory === 'function') {
                        const bInv = await bridgeClient.getPlayerInventory(auth.user.mcUsername)
                        if (bInv.ok) {
                            source = 'bridge'
                            online = Boolean(bInv.online)
                            freeSlots = bInv.freeSlots ?? null
                            rawItems = Array.isArray(bInv.items) ? bInv.items : []
                        } else if (bInv.reason && bInv.reason !== 'not-found') {
                            note = bInv.reason
                        }
                    }

                    if (source === 'none') {
                        const mcSt = activeSession.client.getState?.() || activeSession.mcState
                        if (mcSt?.status === 'online' && typeof activeSession.client.getInventory === 'function') {
                            source = 'bot'
                            online = true
                            rawItems = activeSession.client.getInventory() || []
                            const used = new Set(rawItems.map((it) => it.slot).filter((s) => s >= 9 && s <= 44))
                            freeSlots = Math.max(0, 36 - used.size)
                        }
                    }

                    const shopSellById = new Map()
                    for (const s of datasets.shopNormalized || []) {
                        if (!s?.id || s.sellable === false || s.sell_unit == null) continue
                        const prev = shopSellById.get(s.id)
                        if (!prev) {
                            shopSellById.set(s.id, s)
                        } else if (prev !== 'ambiguous') {
                            if (prev.sell_unit !== s.sell_unit || prev.displayName !== s.displayName) {
                                shopSellById.set(s.id, 'ambiguous')
                            }
                        }
                    }

                    const items = rawItems.map((it) => {
                        const match = shopSellById.get(it.id)
                        const validMatch = match && match !== 'ambiguous' ? match : null
                        const hasEnchants = Array.isArray(it.enchants) && it.enchants.length > 0
                        const stackSize = getItemStackSize(it.id)
                        return {
                            slot: it.slot,
                            id: it.id,
                            displayName: it.displayName || validMatch?.displayName || it.id,
                            count: it.count || 1,
                            enchants: Array.isArray(it.enchants) ? it.enchants.map(formatEnchantEntry).filter(Boolean) : [],
                            stackSize,
                            sellable: Boolean(validMatch && !hasEnchants),
                            sell_unit: validMatch ? validMatch.sell_unit : null,
                            shopPath: validMatch ? validMatch.path : null
                        }
                    })

                    sendJson(res, 200, { ok: true, source, online, freeSlots, items, ...(note ? { note } : {}) })
                    return
                }
                if (req.method === 'GET' && pathname === '/api/riwayat') {
                    if (!requireActiveUser(auth, res)) return
                    if (auth.user?.mcUsername && typeof bridgeClient.getPlayerRiwayat === 'function') {
                        const caps = await ensureBridgeCapabilities()
                        if (shouldUseBridge({ dataSource: config.dataSource || 'auto', bridgeEnabled: bridgeClient.isEnabled?.(), capability: Boolean(caps?.playerRiwayat) })) {
                            const rRes = await bridgeClient.getPlayerRiwayat(auth.user.mcUsername, { limit: 200 })
                            if (rRes.ok) {
                                sendJson(res, 200, normalizeBridgePlayerRiwayat(rRes.data))
                                return
                            }
                        }
                    }
                    sendJson(res, 200, activeSession.riwayat || EMPTY_RIWAYAT)
                    return
                }
                if (req.method === 'GET' && pathname === '/api/chat') {
                    if (!requireActiveUser(auth, res)) return
                    sendJson(res, 200, { messages: activeSession.chatLog })
                    return
                }
                if (req.method === 'GET' && pathname === '/api/sync/logs') {
                    if (!requireActiveUser(auth, res)) return
                    sendJson(res, 200, { logs: activeSession.syncLogs })
                    return
                }
                if (req.method === 'GET' && pathname === '/api/bridge/status') {
                    const enabled = Boolean(bridgeClient.isEnabled?.())
                    const dataSource = config.dataSource || 'auto'
                    const authScheme = bridgeClient.getAuthScheme?.() || config.bridge?.authScheme || 'v1'
                    if (!enabled) {
                        sendJson(res, 200, {
                            enabled: false,
                            online: false,
                            dataSource,
                            authScheme,
                            apiVersion: null,
                            capabilities: null,
                            supportsOfflineDelivery: false,
                            player: null
                        })
                        return
                    }
                    const health = await bridgeClient.health()
                    let player = null
                    const statusKey = health.ok ? 'ok' : `${health.status || 503}:${health.reason || 'shop-unavailable'}`
                    if (statusKey !== lastBridgeLogKey) {
                        lastBridgeLogKey = statusKey
                        if (health.ok) {
                            emitLog('BRIDGE', `health -> OK (${health.shopPlugin || 'bridge'}, v${health.apiVersion || 1})`)
                        } else {
                            emitLog('BRIDGE', `health -> ${health.status || 503} ${health.reason || 'shop-unavailable'}${health.message ? ` (${health.message})` : ''}`)
                        }
                    }
                    if (health.ok) {
                        bridgeCapabilities = health.capabilities || {}
                        bridgeCapabilitiesAt = Date.now()
                        bridgeOnline = true
                        bridgeApiVersion = health.apiVersion || 1
                    } else {
                        bridgeOnline = false
                    }
                    if (health.ok && isActive && auth.user?.mcUsername) {
                        const p = await bridgeClient.getPlayer(auth.user.mcUsername)
                        if (p.ok) {
                            player = {
                                ok: true,
                                mcUsername: p.mcUsername,
                                online: p.online,
                                balance: p.balance,
                                freeSlots: p.freeSlots
                            }
                        } else {
                            player = { ok: false, reason: p.reason, message: p.message }
                        }
                    }
                    sendJson(res, 200, {
                        enabled: true,
                        online: Boolean(health.ok),
                        dataSource,
                        authScheme,
                        apiVersion: health.ok ? (health.apiVersion || 1) : null,
                        capabilities: health.ok && health.capabilities ? health.capabilities : null,
                        serverVersion: health.ok ? health.serverVersion : '',
                        shopPlugin: health.ok ? health.shopPlugin : '',
                        supportsOfflineDelivery: health.ok ? Boolean(health.supportsOfflineDelivery) : false,
                        ...(health.ok ? {} : {
                            errorReason: health.reason || 'shop-unavailable',
                            errorMessage: health.message || 'Bridge unavailable.'
                        }),
                        player
                    })
                    return
                }
                if (req.method === 'GET' && pathname === '/api/bridge/orders') {
                    if (!requireActiveUser(auth, res)) return
                    sendJson(res, 200, { orders: loadUserOrders(userOrdersPath(auth.user.id)) })
                    return
                }
                if (req.method === 'GET' && pathname === '/api/commands/complete') {
                    if (!requireActiveUser(auth, res)) return
                    const prefix = url.searchParams.get('prefix') || '/'
                    const bot = activeSession.client.getBot?.()
                    const curState = activeSession.client.getState?.() || activeSession.mcState
                    if (!bot || curState.status !== 'online' || activeSession.syncRunning || curState.busy) {
                        sendJson(res, 200, { prefix, matches: [] })
                        return
                    }
                    const matches = await discoverCommandsFn(bot, prefix, 2000)
                    sendJson(res, 200, { prefix, matches })
                    return
                }

                // --- Admin GET endpoints ---
                if (req.method === 'GET' && pathname === '/api/admin/overview') {
                    if (!requireAdmin(auth, res)) return
                    if ((config.dataSource || 'auto') === 'bridge') {
                        await ensureBridgeCapabilities()
                        await pollBridgeServerStatus()
                    }
                    const guestSync = sessions.getGuestSyncInfo()
                    const guestOnlineNow = sessions.getGuestState().status === 'online'
                    const useBridgeStatus = !guestOnlineNow && Boolean(bridgeServerStatus)
                    sendJson(res, 200, {
                        guest: {
                            username: sessions.guestUsername,
                            state: sessions.getGuestState(),
                            onlinePlayers: useBridgeStatus ? bridgeServerStatus.onlinePlayers : sessions.getGuestOnlinePlayers(),
                            onlinePlayerList: useBridgeStatus ? bridgeServerStatus.players : sessions.getGuestOnlinePlayerList(),
                            syncRunning: guestSync.running,
                            syncKind: guestSync.kind,
                            tps: sessions.getGuestTps() ?? bridgeServerStatus?.tps ?? null,
                            inventory: sessions.getGuestInventory(),
                            position: sessions.getGuestPosition(),
                            returnCmd: sessions.guestReturnCmd,
                            syncLogs: sessions.getGuestSyncLogs(),
                            chatLog: sessions.getGuestChatLog()
                        },
                        bridge: {
                            enabled: Boolean(bridgeClient.isEnabled?.()),
                            online: Boolean(bridgeOnline),
                            dataSource: config.dataSource || 'auto',
                            authScheme: bridgeClient.getAuthScheme?.() || config.bridge?.authScheme || 'v1',
                            apiVersion: bridgeApiVersion,
                            capabilities: bridgeCapabilities ? { ...bridgeCapabilities } : null,
                            tps: bridgeServerStatus?.tps ?? null,
                            onlinePlayers: bridgeServerStatus?.onlinePlayers ?? null,
                            maxPlayers: bridgeServerStatus?.maxPlayers ?? null
                        },
                        driftWarnings: flattenDriftWarnings(datasets?.driftState),
                        activeBots: sessions.countActiveBots(),
                        activeUsers: sessions.listActiveUsers(),
                        settings: authStore.getSettings(),
                        autoSync: getAutoSyncSnapshot(),
                        users: authStore.listUsers()
                    })
                    return
                }

                // --- Mutating routes (POST / PATCH / DELETE) ---
                if (req.method === 'POST' || req.method === 'PATCH' || req.method === 'DELETE') {
                    const parsed = await readJsonBody(req)
                    if (!parsed.ok) {
                        sendJson(res, parsed.status, { ok: false, reason: parsed.reason, message: parsed.message })
                        return
                    }
                    const data = parsed.data || {}
                    const isHttps = isHttpsRequest(req, { trustedHosts })

                    // Auth routes
                    if (req.method === 'POST' && pathname === '/api/auth/register') {
                        const ip = resolveClientIp(req, { trustedHosts, trustCfHeader })
                        const rrl = checkRegisterLimit(ip)
                        if (!rrl.ok) {
                            sendJson(res, 429, {
                                ok: false,
                                reason: 'rate-limited',
                                message: `Too many registration attempts. Try again in ${rrl.retryAfterSec}s.`
                            })
                            return
                        }
                        recordRegisterAttempt(ip)
                        const result = authStore.registerUser({
                            webUsername: data.webUsername,
                            password: data.password,
                            mcUsername: data.mcUsername
                        })
                        if (!result.ok) {
                            const status = result.reason === 'registration-disabled'
                                ? 403
                                : (result.reason?.endsWith('-taken') ? 409 : 400)
                            sendJson(res, status, result)
                            return
                        }
                        broadcastAdmins('admin_users_updated', { reason: 'register', userId: result.user?.id })
                        sendJson(res, 201, result)
                        return
                    }
                    if (req.method === 'POST' && pathname === '/api/auth/login') {
                        const ip = resolveClientIp(req, { trustedHosts, trustCfHeader })
                        const rl = checkRateLimit(ip)
                        if (!rl.ok) {
                            sendJson(res, 429, {
                                ok: false,
                                reason: 'rate-limited',
                                message: `Too many failed login attempts. Try again in ${rl.retryAfterSec}s.`
                            })
                            return
                        }
                        const result = authStore.authenticateUser({
                            webUsername: data.webUsername,
                            password: data.password
                        })
                        if (!result.ok) {
                            recordLoginFailure(ip)
                            sendJson(res, 401, result)
                            return
                        }
                        loginAttempts.delete(ip)
                        const { token } = authStore.createSession(result.user.id)
                        const maxAgeSec = (config.authConfig?.sessionTtlHours || 168) * 3600
                        sendJson(
                            res,
                            200,
                            { ok: true, user: result.user },
                            { 'Set-Cookie': buildCookieHeader(token, { maxAgeSec, isHttps }) }
                        )
                        return
                    }
                    if (req.method === 'POST' && pathname === '/api/auth/logout') {
                        if (auth.token) {
                            const tokenHash = hashSessionToken(auth.token)
                            if (auth.user) sessions.closeSseByTokenHash(auth.user.id, tokenHash)
                            authStore.revokeSession(auth.token)
                        }
                        sendJson(
                            res,
                            200,
                            { ok: true },
                            { 'Set-Cookie': buildCookieHeader('', { maxAgeSec: 0, isHttps }) }
                        )
                        return
                    }

                    // Self-service account routes (any logged-in user)
                    if (req.method === 'POST' && pathname === '/api/account/password') {
                        if (!requireAuth(auth, res)) return
                        const ip = resolveClientIp(req, { trustedHosts, trustCfHeader })
                        const acctKey = `acct:${auth.user.id}:${ip}`
                        const rl = checkRateLimit(acctKey)
                        if (!rl.ok) {
                            sendJson(res, 429, { ok: false, reason: 'rate-limited', message: `Too many failed attempts. Try again in ${rl.retryAfterSec}s.` })
                            return
                        }
                        const result = authStore.changePassword(
                            auth.user.id,
                            { currentPassword: data.currentPassword, newPassword: data.newPassword },
                            auth.token
                        )
                        if (!result.ok) {
                            if (result.reason === 'wrong-password') recordLoginFailure(acctKey)
                            sendJson(res, result.reason === 'wrong-password' ? 403 : 400, result)
                            return
                        }
                        loginAttempts.delete(acctKey)
                        const keepHash = auth.token ? hashSessionToken(auth.token) : null
                        sessions.closeSseExceptTokenHash(auth.user.id, keepHash)
                        sendJson(res, 200, result)
                        return
                    }
                    if (req.method === 'POST' && pathname === '/api/account/mc-username') {
                        if (!requireAuth(auth, res)) return
                        const ip = resolveClientIp(req, { trustedHosts, trustCfHeader })
                        const acctKey = `acct:${auth.user.id}:${ip}`
                        const rl = checkRateLimit(acctKey)
                        if (!rl.ok) {
                            sendJson(res, 429, { ok: false, reason: 'rate-limited', message: `Too many failed attempts. Try again in ${rl.retryAfterSec}s.` })
                            return
                        }
                        const result = authStore.updateMcUsername(auth.user.id, {
                            mcUsername: data.mcUsername,
                            currentPassword: data.currentPassword
                        })
                        if (!result.ok) {
                            if (result.reason === 'wrong-password') recordLoginFailure(acctKey)
                            const status = result.reason === 'wrong-password'
                                ? 403
                                : (result.reason === 'mc-username-taken' ? 409 : 400)
                            sendJson(res, status, result)
                            return
                        }
                        loginAttempts.delete(acctKey)
                        pendingLinks.delete(auth.user.id)
                        sessions.removeUserSession(auth.user.id)
                        if (result.user?.status === 'pending') {
                            broadcastAdmins('admin_users_updated', { reason: 'mc-username', userId: auth.user.id })
                        }
                        sendJson(res, 200, result)
                        return
                    }
                    if (req.method === 'POST' && pathname === '/api/account/link/request') {
                        if (!requireAuth(auth, res)) return
                        if (auth.user?.status === 'suspended' || auth.user?.status === 'rejected') {
                            sendJson(res, 403, { ok: false, reason: 'account-disabled', message: 'Account is suspended or rejected.' })
                            return
                        }
                        if (!auth.user?.mcUsername) {
                            sendJson(res, 400, { ok: false, reason: 'missing-mc-username', message: 'Set your Minecraft username first.' })
                            return
                        }
                        const rl = checkLinkRate(`req:${auth.user.id}`, 3)
                        if (!rl.ok) {
                            sendJson(res, 429, { ok: false, reason: 'rate-limited', message: `Too many pairing requests. Try again in ${rl.retryAfterSec}s.` }, { 'Retry-After': String(rl.retryAfterSec) })
                            return
                        }
                        if (!bridgeClient.isEnabled?.() || typeof bridgeClient.requestLink !== 'function') {
                            sendJson(res, 503, { ok: false, reason: 'bridge-disabled', message: 'Bridge pairing is not enabled.' })
                            return
                        }
                        const caps = await ensureBridgeCapabilities()
                        if (!caps?.link) {
                            sendJson(res, 503, { ok: false, reason: 'service-unavailable', message: 'Bridge pairing is not supported.' })
                            return
                        }
                        const linkRes = await bridgeClient.requestLink({ mcUsername: auth.user.mcUsername, ttlSeconds: 300 })
                        if (!linkRes.ok) {
                            sendJson(res, linkRes.status || 503, { ok: false, reason: linkRes.reason || 'service-unavailable', message: linkRes.message || 'Failed to request pairing code.' })
                            return
                        }
                        const { code, pairToken, command, expiresAt, mcUsername } = linkRes.data || {}
                        if (!code || !pairToken) {
                            sendJson(res, 503, { ok: false, reason: 'service-unavailable', message: 'Incomplete pairing response from Bridge.' })
                            return
                        }
                        pendingLinks.set(auth.user.id, {
                            code: String(code).toUpperCase(),
                            pairToken: String(pairToken),
                            mcUsername: String(mcUsername || auth.user.mcUsername),
                            expiresAt: expiresAt || null
                        })
                        sendJson(res, 200, {
                            ok: true,
                            mcUsername: String(mcUsername || auth.user.mcUsername),
                            code: String(code).toUpperCase(),
                            command: String(command || `/mcbridge link ${code}`),
                            expiresAt: expiresAt || null
                        })
                        return
                    }
                    if (req.method === 'POST' && pathname === '/api/account/link/verify') {
                        if (!requireAuth(auth, res)) return
                        if (auth.user?.status === 'suspended' || auth.user?.status === 'rejected') {
                            pendingLinks.delete(auth.user.id)
                            sendJson(res, 403, { ok: false, reason: 'account-disabled', message: 'Account is suspended or rejected.' })
                            return
                        }
                        const rl = checkLinkRate(`ver:${auth.user.id}`, 30)
                        if (!rl.ok) {
                            sendJson(res, 429, { ok: false, reason: 'rate-limited', message: `Too many verify checks. Try again in ${rl.retryAfterSec}s.` }, { 'Retry-After': String(rl.retryAfterSec) })
                            return
                        }
                        const pending = pendingLinks.get(auth.user.id)
                        if (!pending || pending.mcUsername.toLowerCase() !== String(auth.user.mcUsername || '').toLowerCase()) {
                            pendingLinks.delete(auth.user.id)
                            sendJson(res, 404, { ok: false, reason: 'link-not-found', message: 'No active pairing code. Request a new code first.' })
                            return
                        }
                        if (!bridgeClient.isEnabled?.() || typeof bridgeClient.getLinkStatus !== 'function') {
                            sendJson(res, 503, { ok: false, reason: 'bridge-disabled', message: 'Bridge pairing is not enabled.' })
                            return
                        }
                        const pollRes = await bridgeClient.getLinkStatus({ code: pending.code, pairToken: pending.pairToken })
                        if (!pollRes.ok) {
                            if (pollRes.status === 404) pendingLinks.delete(auth.user.id)
                            sendJson(res, pollRes.status || 503, { ok: false, reason: pollRes.reason || 'link-not-found', message: pollRes.message || 'Failed to verify pairing code.' })
                            return
                        }
                        const status = pollRes.data?.status || 'pending'
                        const verifiedAt = pollRes.data?.verifiedAt || null
                        if (status === 'verified') {
                            pendingLinks.delete(auth.user.id)
                            const updated = authStore.markMcVerified(auth.user.id, verifiedAt)
                            if (!updated.ok) {
                                sendJson(res, updated.reason === 'account-disabled' ? 403 : 400, updated)
                                return
                            }
                            sendJson(res, 200, { ok: true, status: 'verified', verifiedAt: updated.user?.mcVerifiedAt || verifiedAt, user: updated.user })
                            return
                        }
                        if (status === 'expired') {
                            pendingLinks.delete(auth.user.id)
                        }
                        sendJson(res, 200, { ok: true, status, verifiedAt })
                        return
                    }
                    if (req.method === 'POST' && pathname === '/api/account/mc-auth-mode') {
                        if (!requireAuth(auth, res)) return
                        const ip = resolveClientIp(req, { trustedHosts, trustCfHeader })
                        const acctKey = `acct:${auth.user.id}:${ip}`
                        const rl = checkRateLimit(acctKey)
                        if (!rl.ok) {
                            sendJson(res, 429, { ok: false, reason: 'rate-limited', message: `Too many failed attempts. Try again in ${rl.retryAfterSec}s.` })
                            return
                        }
                        const reqMode = String(data.mcAuthMode || '').trim().toLowerCase()
                        if (reqMode === 'microsoft' && !config.allowMicrosoftAuth) {
                            sendJson(res, 403, {
                                ok: false,
                                reason: 'microsoft-auth-disabled',
                                message: 'Microsoft authentication is disabled by admin.'
                            })
                            return
                        }
                        const result = authStore.updateMcAuthMode(auth.user.id, {
                            mcAuthMode: reqMode,
                            currentPassword: data.currentPassword
                        })
                        if (!result.ok) {
                            if (result.reason === 'wrong-password') recordLoginFailure(acctKey)
                            const status = result.reason === 'wrong-password' ? 403 : 400
                            sendJson(res, status, result)
                            return
                        }
                        loginAttempts.delete(acctKey)
                        sessions.clearUserMsaCache(auth.user.id)
                        sessions.getUserSession(result.user)
                        sendJson(res, 200, result)
                        return
                    }
                    if (req.method === 'DELETE' && pathname === '/api/account/mc-auth-cache') {
                        if (!requireAuth(auth, res)) return
                        const ip = resolveClientIp(req, { trustedHosts, trustCfHeader })
                        const acctKey = `acct:${auth.user.id}:${ip}`
                        const rl = checkRateLimit(acctKey)
                        if (!rl.ok) {
                            sendJson(res, 429, { ok: false, reason: 'rate-limited', message: `Too many failed attempts. Try again in ${rl.retryAfterSec}s.` })
                            return
                        }
                        const verified = authStore.verifyUserPassword(auth.user.id, data.currentPassword)
                        if (!verified.ok) {
                            if (verified.reason === 'wrong-password') recordLoginFailure(acctKey)
                            sendJson(res, verified.reason === 'wrong-password' ? 403 : 400, verified)
                            return
                        }
                        loginAttempts.delete(acctKey)
                        sessions.clearUserMsaCache(auth.user.id)
                        sendJson(res, 200, { ok: true })
                        return
                    }
                    if (req.method === 'DELETE' && pathname === '/api/account') {
                        if (!requireAuth(auth, res)) return
                        const ip = resolveClientIp(req, { trustedHosts, trustCfHeader })
                        const acctKey = `acct:${auth.user.id}:${ip}`
                        const rl = checkRateLimit(acctKey)
                        if (!rl.ok) {
                            sendJson(res, 429, { ok: false, reason: 'rate-limited', message: `Too many failed attempts. Try again in ${rl.retryAfterSec}s.` })
                            return
                        }
                        const result = authStore.deleteUser(auth.user.id, { currentPassword: data.currentPassword })
                        if (!result.ok) {
                            if (result.reason === 'wrong-password') recordLoginFailure(acctKey)
                            const status = result.reason === 'wrong-password'
                                ? 403
                                : (result.reason === 'cannot-remove-last-admin' ? 409 : 400)
                            sendJson(res, status, result)
                            return
                        }
                        loginAttempts.delete(acctKey)
                        pendingLinks.delete(auth.user.id)
                        closeUserStatusSse(auth.user.id)
                        sessions.removeUserSession(auth.user.id)
                        broadcastAdmins('admin_users_updated', { reason: 'account-deleted', userId: auth.user.id })
                        sendJson(
                            res,
                            200,
                            { ok: true },
                            { 'Set-Cookie': buildCookieHeader('', { maxAgeSec: 0, isHttps }) }
                        )
                        return
                    }

                    // Active-user personal controls
                    if (req.method === 'POST' && pathname === '/api/connect') {
                        if (!requireActiveUser(auth, res)) return
                        const result = await sessions.connectUser(auth.user)
                        if (!result.ok) {
                            const message = result.message
                                || result.error
                                || (result.secondsLeft != null ? `Cooldown active: wait ${result.secondsLeft}s.` : `Cannot connect (${result.reason || 'error'}).`)
                            sendJson(res, 409, { ...result, message })
                            return
                        }
                        sendJson(res, 200, result)
                        return
                    }
                    if (req.method === 'POST' && pathname === '/api/disconnect') {
                        if (!requireActiveUser(auth, res)) return
                        sessions.disconnectUser(auth.user.id)
                        sendJson(res, 200, { ok: true })
                        return
                    }
                    if (req.method === 'POST' && pathname === '/api/balance/refresh') {
                        if (!requireActiveUser(auth, res)) return
                        if ((config.dataSource || 'auto') === 'bridge' && bridgeClient.isEnabled?.()) {
                            const mcSt = activeSession.client.getState?.() || activeSession.mcState
                            if (mcSt?.status !== 'online') {
                                const bal = await refreshSessionBridgeBalance(auth.user, activeSession, { force: true })
                                if (bal == null) {
                                    sendJson(res, 503, { ok: false, reason: 'service-unavailable', message: 'Cannot refresh balance from Bridge.' })
                                    return
                                }
                                sendJson(res, 200, { ok: true, source: 'bridge', balance: bal })
                                return
                            }
                        }
                        const ok = Boolean(activeSession.client.refreshBalance?.())
                        if (!ok) {
                            sendJson(res, 409, { ok: false, reason: 'unavailable', message: 'Cannot refresh balance while offline or busy.' })
                            return
                        }
                        sendJson(res, 200, { ok: true })
                        return
                    }
                    if (req.method === 'POST' && pathname === '/api/chat') {
                        if (!requireActiveUser(auth, res)) return
                        if (typeof data.message !== 'string') {
                            sendJson(res, 400, { ok: false, reason: 'invalid-message', message: 'Message must be a string.' })
                            return
                        }
                        const message = data.message.trim()
                        if (!message) {
                            sendJson(res, 400, { ok: false, reason: 'empty', message: 'Message cannot be empty.' })
                            return
                        }
                        const result = activeSession.client.sendChat(message)
                        if (!result.ok) {
                            const status = result.reason === 'offline' || result.reason === 'busy' ? 409 : 400
                            sendJson(res, status, result)
                            return
                        }
                        sendJson(res, 200, result)
                        return
                    }
                    if (req.method === 'POST' && pathname === '/api/bridge/orders') {
                        if (!requireActiveUser(auth, res)) return
                        if (!bridgeClient.isEnabled?.()) {
                            sendJson(res, 503, { ok: false, reason: 'bridge-disabled', message: 'Bridge integration is not enabled.' })
                            return
                        }
                        if (!auth.user.mcUsername) {
                            sendJson(res, 400, { ok: false, reason: 'missing-mc-username', message: 'Link a Minecraft username in Account first.' })
                            return
                        }
                        const rl = checkBucket(orderAttempts, auth.user.id, 10)
                        if (!rl.ok) {
                            sendJson(res, 429, { ok: false, reason: 'rate-limited', message: 'Too many orders. Please wait a minute.' })
                            return
                        }
                        recordBucket(orderAttempts, auth.user.id, 60 * 1000)

                        let orderId
                        let idempotencyKey
                        let rawBody
                        let orderSummary
                        const retryKey = data.retryOrderId ? `${auth.user.id}:${String(data.retryOrderId)}` : ''
                        if (retryKey && pendingBridgeRetries.has(retryKey)) {
                            const saved = pendingBridgeRetries.get(retryKey)
                            orderId = saved.orderId
                            idempotencyKey = saved.idempotencyKey
                            rawBody = saved.rawBody
                            orderSummary = saved.summary
                        } else {
                            if (retryKey) {
                                sendJson(res, 404, { ok: false, reason: 'retry-expired', message: 'Retry session expired. Review cart and submit again.' })
                                return
                            }
                            const checked = validateBridgeOrderRequest(data, datasets.shopNormalized || [])
                            if (!checked.ok) {
                                sendJson(res, 400, checked)
                                return
                            }
                            orderId = `ord_${crypto.randomBytes(6).toString('hex')}`
                            idempotencyKey = crypto.randomUUID()
                            const bridgePayload = {
                                orderId,
                                mcUsername: auth.user.mcUsername,
                                side: checked.side,
                                items: checked.items,
                                maxSlippagePct: checked.maxSlippagePct,
                                deliverIfOffline: checked.deliverIfOffline
                            }
                            rawBody = JSON.stringify(bridgePayload)
                            orderSummary = {
                                side: checked.side,
                                itemCount: checked.items.length,
                                items: checked.items.map((it) => ({ id: it.id, displayName: it.displayName, qty: it.qty, unitPrice: it.expectedUnitPrice })),
                                estimatedTotal: checked.estimatedTotal
                            }
                        }

                        const outPath = userOrdersPath(auth.user.id)
                        const result = await bridgeClient.submitOrder({ orderId, idempotencyKey, rawBody })
                        if (result.ok) {
                            if (retryKey) pendingBridgeRetries.delete(retryKey)
                            const d = result.data || {}
                            const receipt = {
                                orderId: d.orderId || orderId,
                                status: d.status || 'completed',
                                delivery: d.delivery || 'inventory',
                                side: d.side || orderSummary.side,
                                total: d.total ?? orderSummary.estimatedTotal,
                                balanceAfter: d.balanceAfter ?? null,
                                items: Array.isArray(d.items) ? d.items : orderSummary.items,
                                createdAt: nowFn().toISOString()
                            }
                            appendUserOrder(outPath, receipt)
                            emitLog('BRIDGE', `order ${receipt.orderId} ${receipt.side} ${receipt.status} (${receipt.delivery})`)
                            sendJson(res, 200, { ok: true, ...receipt })
                            return
                        }

                        if (result.retryable) {
                            pendingBridgeRetries.set(`${auth.user.id}:${orderId}`, {
                                orderId,
                                idempotencyKey,
                                rawBody,
                                summary: orderSummary
                            })
                            if (pendingBridgeRetries.size > 200) {
                                const oldest = pendingBridgeRetries.keys().next().value
                                pendingBridgeRetries.delete(oldest)
                            }
                            appendUserOrder(outPath, {
                                orderId,
                                status: 'pending-retry',
                                delivery: null,
                                side: orderSummary.side,
                                total: orderSummary.estimatedTotal,
                                items: orderSummary.items,
                                message: result.message,
                                createdAt: nowFn().toISOString()
                            })
                        } else if (retryKey) {
                            pendingBridgeRetries.delete(retryKey)
                        }
                        emitLog('BRIDGE', `order ${orderSummary.side} -> ${result.status || 503} ${result.reason || 'shop-unavailable'}${result.message ? ` (${result.message})` : ''}`)
                        sendJson(res, result.status || 503, {
                            ok: false,
                            orderId,
                            reason: result.reason || 'shop-unavailable',
                            message: result.message || 'Bridge order failed.',
                            retryable: Boolean(result.retryable),
                            ...(Array.isArray(result.data?.items) ? { items: result.data.items } : {})
                        })
                        return
                    }
                    if (req.method === 'POST' && pathname === '/api/sync/bridge') {
                        if (!requireAdmin(auth, res)) return
                        if (data.kinds !== undefined) {
                            const normalizedKinds = Array.isArray(data.kinds)
                                ? data.kinds.map((k) => String(k || '').trim().toLowerCase())
                                : null
                            if (!normalizedKinds || normalizedKinds.length === 0 || normalizedKinds.some((k) => !VALID_PUBLIC_SYNC_KINDS.has(k))) {
                                sendJson(res, 400, { ok: false, reason: 'invalid-kinds', message: 'kinds must be a non-empty array of valid dataset names.' })
                                return
                            }
                            data.kinds = [...new Set(normalizedKinds)]
                        }
                        const result = await syncPublicFromBridge({ kinds: data.kinds, force: Boolean(data.force) })
                        if (!result.ok) {
                            sendJson(res, 503, result)
                            return
                        }
                        sendJson(res, 200, result)
                        return
                    }
                    if (req.method === 'POST' && pathname.startsWith('/api/sync/')) {
                        if (!requireActiveUser(auth, res)) return
                        const kind = pathname.slice('/api/sync/'.length)
                        if (!VALID_USER_SYNC_KINDS.has(kind)) {
                            sendJson(res, 400, { ok: false, reason: 'invalid-kind', message: `Unknown sync kind "${kind}".` })
                            return
                        }
                        if ((config.dataSource || 'auto') === 'bridge' && bridgeClient.isEnabled?.()) {
                            if (VALID_PUBLIC_SYNC_KINDS.has(kind)) {
                                const bRes = await syncPublicFromBridge({ kinds: [kind], force: Boolean(data.force) })
                                sendJson(res, bRes.ok ? 200 : 503, bRes)
                                return
                            }
                            if (kind === 'riwayat') {
                                const caps = await ensureBridgeCapabilities()
                                if (caps?.playerRiwayat && auth.user?.mcUsername && typeof bridgeClient.getPlayerRiwayat === 'function') {
                                    const rRes = await bridgeClient.getPlayerRiwayat(auth.user.mcUsername, { limit: 200 })
                                    if (!rRes.ok) {
                                        sendJson(res, rRes.status || 503, { ok: false, reason: rRes.reason || 'service-unavailable', message: rRes.message || 'Bridge riwayat sync failed.' })
                                        return
                                    }
                                    const norm = normalizeBridgePlayerRiwayat(rRes.data)
                                    activeSession.riwayat = norm
                                    activeSession.broadcast('dataset_updated', { kind: 'riwayat' })
                                    activeSession.broadcast('state', getUserStateSnapshot(auth.user, activeSession))
                                    sendJson(res, 200, { ok: true, kind: 'riwayat', source: 'bridge', count: norm.items.length })
                                    return
                                }
                                sendJson(res, 503, { ok: false, reason: 'service-unavailable', message: 'Bridge riwayat capability is unavailable.' })
                                return
                            }
                        }
                        const result = await runUserSync(auth.user, activeSession, kind, data)
                        sendJson(
                            res,
                            result.status,
                            result.ok ? { ok: true, kind: result.kind } : { ok: false, reason: result.reason, message: result.message }
                        )
                        return
                    }

                    // Admin routes
                    if (req.method === 'PATCH' && pathname === '/api/admin/settings') {
                        if (!requireAdmin(auth, res)) return
                        let patch = data
                        if (data.autoSync && typeof data.autoSync === 'object') {
                            const curAuto = authStore.getSettings().autoSync
                            const nextCron = data.autoSync.cron !== undefined ? String(data.autoSync.cron).trim() : curAuto.cron
                            const cronCheck = validateCronSchedule(nextCron, nowFn())
                            if (!cronCheck.ok) {
                                sendJson(res, 400, { ok: false, reason: 'invalid-cron', message: cronCheck.message })
                                return
                            }
                            let nextKinds = curAuto.kinds
                            if (data.autoSync.kinds !== undefined) {
                                if (!Array.isArray(data.autoSync.kinds)) {
                                    sendJson(res, 400, { ok: false, reason: 'invalid-kinds', message: 'autoSync.kinds must be an array.' })
                                    return
                                }
                                const validSet = new Set(VALID_AUTO_SYNC_KINDS)
                                nextKinds = [...new Set(data.autoSync.kinds.map((k) => String(k || '').trim().toLowerCase()).filter((k) => validSet.has(k)))]
                            }
                            const nextEnabled = typeof data.autoSync.enabled === 'boolean' ? data.autoSync.enabled : curAuto.enabled
                            if (nextEnabled && nextKinds.length === 0) {
                                sendJson(res, 400, { ok: false, reason: 'empty-kinds', message: 'Select at least one dataset for auto-sync.' })
                                return
                            }
                            patch = {
                                ...data,
                                autoSync: { enabled: nextEnabled, cron: cronCheck.expression, kinds: nextKinds }
                            }
                        }
                        const next = authStore.updateSettings(patch)
                        if (patch.autoSync) {
                            refreshNextAutoSyncRun(nowFn())
                            emitLog('AUTO-SYNC', `settings updated enabled=${next.autoSync.enabled ? 'on' : 'off'} cron="${next.autoSync.cron}" kinds=${next.autoSync.kinds.join(',') || 'none'}`)
                        }
                        broadcastPublic('public_state', getPublicStateSnapshot())
                        sendJson(res, 200, { ok: true, settings: next, autoSync: getAutoSyncSnapshot() })
                        return
                    }
                    if (req.method === 'POST' && pathname === '/api/admin/guest/auto-sync/run') {
                        if (!requireAdmin(auth, res)) return
                        const result = await runScheduledAutoSync('manual')
                        sendJson(res, result.status, result)
                        return
                    }
                    if (req.method === 'POST' && pathname === '/api/admin/guest/connect') {
                        if (!requireAdmin(auth, res)) return
                        const result = await sessions.connectGuest()
                        if (!result.ok) {
                            sendJson(res, 409, { ...result, message: result.message || result.error || 'Cannot connect guest bot.' })
                            return
                        }
                        sendJson(res, 200, result)
                        return
                    }
                    if (req.method === 'POST' && pathname === '/api/admin/guest/disconnect') {
                        if (!requireAdmin(auth, res)) return
                        sessions.disconnectGuest()
                        sendJson(res, 200, { ok: true })
                        return
                    }
                    if (req.method === 'POST' && pathname === '/api/admin/guest/return') {
                        if (!requireAdmin(auth, res)) return
                        const result = sessions.sendGuestReturn()
                        emitLog('GUEST', `sent return cmd "${sessions.guestReturnCmd}" -> ${result.ok ? 'ok' : (result.reason || 'failed')}`)
                        if (!result.ok) {
                            sendJson(res, 409, result)
                            return
                        }
                        sendJson(res, 200, result)
                        return
                    }
                    if (req.method === 'POST' && pathname === '/api/admin/guest/chat') {
                        if (!requireAdmin(auth, res)) return
                        if (typeof data.message !== 'string') {
                            sendJson(res, 400, { ok: false, reason: 'invalid-message', message: 'Message must be a string.' })
                            return
                        }
                        const message = data.message.trim()
                        if (!message) {
                            sendJson(res, 400, { ok: false, reason: 'empty', message: 'Message cannot be empty.' })
                            return
                        }
                        const result = sessions.sendGuestChat(message)
                        emitLog('GUEST', `sent "${message}" -> ${result.ok ? 'ok' : (result.reason || 'failed')}`)
                        if (!result.ok) {
                            const status = result.reason === 'offline' || result.reason === 'busy' ? 409 : 400
                            sendJson(res, status, result)
                            return
                        }
                        sendJson(res, 200, result)
                        return
                    }
                    if (req.method === 'POST' && pathname.startsWith('/api/admin/guest/sync/')) {
                        if (!requireAdmin(auth, res)) return
                        const kind = pathname.slice('/api/admin/guest/sync/'.length)
                        if (!VALID_PUBLIC_SYNC_KINDS.has(kind)) {
                            sendJson(res, 400, { ok: false, reason: 'invalid-kind', message: `Unknown public sync kind "${kind}".` })
                            return
                        }
                        const result = await runPublicDatasetSync({
                            bot: sessions.getGuestBot(),
                            state: sessions.getGuestState(),
                            setBusy: (running, k) => sessions.setGuestSyncInfo(running, k),
                            logFn: sessions.appendGuestLog,
                            kind,
                            syncBody: data
                        })
                        sendJson(
                            res,
                            result.status,
                            result.ok ? { ok: true, kind: result.kind } : { ok: false, reason: result.reason, message: result.message }
                        )
                        return
                    }
                    if (req.method === 'POST' && /^\/api\/admin\/users\/[^/]+\/status$/.test(pathname)) {
                        if (!requireAdmin(auth, res)) return
                        const targetId = pathname.split('/')[4]
                        const result = authStore.setUserStatus(targetId, data.status)
                        if (!result.ok) {
                            const status = result.reason === 'not-found'
                                ? 404
                                : (result.reason === 'cannot-remove-last-admin' || result.reason === 'mc-username-taken' ? 409 : 400)
                            sendJson(res, status, result)
                            return
                        }
                        if (data.status !== 'active') {
                            const lockSnap = {
                                ...getPublicStateSnapshot(),
                                mode: result.user?.status || data.status,
                                user: result.user
                            }
                            const targetSession = sessions.getExistingUserSession?.(targetId)
                            if (targetSession) {
                                targetSession.broadcast('state', lockSnap)
                            }
                            sendUserStatusSse(targetId, 'state', lockSnap)
                            pendingLinks.delete(targetId)
                            authStore.revokeUserSessions(targetId)
                            closeUserStatusSse(targetId)
                            sessions.removeUserSession(targetId)
                        } else {
                            const activeSnap = {
                                ...getPublicStateSnapshot(),
                                mode: result.user?.role === 'admin' ? 'admin' : 'user',
                                user: result.user
                            }
                            sendUserStatusSse(targetId, 'state', activeSnap)
                        }
                        broadcastAdmins('admin_users_updated', { reason: 'status', userId: targetId })
                        sendJson(res, 200, result)
                        return
                    }
                    if (req.method === 'POST' && /^\/api\/admin\/users\/[^/]+\/reset-password$/.test(pathname)) {
                        if (!requireAdmin(auth, res)) return
                        const targetId = pathname.split('/')[4]
                        const result = authStore.resetUserPassword(targetId, data.newPassword)
                        if (!result.ok) {
                            sendJson(res, result.reason === 'not-found' ? 404 : 400, result)
                            return
                        }
                        sessions.removeUserSession(targetId)
                        sendJson(res, 200, result)
                        return
                    }
                    if (req.method === 'DELETE' && /^\/api\/admin\/users\/[^/]+$/.test(pathname)) {
                        if (!requireAdmin(auth, res)) return
                        const targetId = pathname.split('/')[4]
                        const result = authStore.deleteUser(targetId, { skipPasswordCheck: true })
                        if (!result.ok) {
                            const status = result.reason === 'not-found' ? 404 : 409
                            sendJson(res, status, result)
                            return
                        }
                        pendingLinks.delete(targetId)
                        closeUserStatusSse(targetId)
                        sessions.removeUserSession(targetId)
                        broadcastAdmins('admin_users_updated', { reason: 'deleted', userId: targetId })
                        sendJson(res, 200, result)
                        return
                    }
                }

                sendJson(res, 404, { ok: false, reason: 'not-found', message: 'API route not found.' })
                return
            }

            if (req.method !== 'GET' && req.method !== 'HEAD') {
                sendJson(res, 405, { ok: false, reason: 'method-not-allowed', message: 'Method not allowed.' })
                return
            }

            const resolved = resolveStaticPath(distDir, rawPathname)
            if (!resolved) {
                res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
                res.end('Not found')
                return
            }

            const ext = path.extname(resolved.filePath).toLowerCase()
            const base = path.basename(resolved.filePath)
            const contentType = MIME_TYPES[ext] || 'application/octet-stream'
            const isNoStore = resolved.isFallback || base === 'sw.js' || base === 'index.html'
            let fileData = fs.readFileSync(resolved.filePath)
            if (base === 'index.html' && contentType.startsWith('text/html')) {
                const parsedHost = parseHostHeader(req.headers.host)
                const trustedSet = new Set((config.webTrustedHosts || []).map((h) => String(h || '').trim().toLowerCase()).filter(Boolean))
                if (parsedHost && trustedSet.has(parsedHost.hostname)) {
                    const originUrl = `https://${parsedHost.hostname}`
                    const rewritten = fileData.toString('utf8')
                        .replace(/content="\/icon-512\.png"/g, `content="${originUrl}/icon-512.png"`)
                        .replace('</head>', `    <meta property="og:url" content="${originUrl}/" />\n  </head>`)
                    fileData = Buffer.from(rewritten, 'utf8')
                }
            }
            res.writeHead(200, {
                'Content-Type': contentType,
                'Cache-Control': isNoStore ? 'no-store' : 'public, max-age=3600',
                'Content-Length': fileData.length,
                ...SECURITY_HEADERS
            })
            if (req.method === 'HEAD') {
                res.end()
            } else {
                res.end(fileData)
            }
        } catch (err) {
            emitLog('HTTP', `500 ${err?.message || err}`)
            if (!res.headersSent) {
                sendJson(res, 500, {
                    ok: false,
                    reason: 'internal-error',
                    message: 'Internal server error.'
                })
            } else {
                try { res.end() } catch (_) {}
            }
        }
    })

    async function start() {
        closed = false
        if (warnOnNoAdmin && !authStore.hasAdmin()) {
            console.warn('[AUTH] No admin account exists and MC_ADMIN_PASSWORD is empty. Running fail-closed in Guest-only mode. Run "npm run admin:reset" or set MC_ADMIN_PASSWORD.')
        }
        const bindHost = normalizeBindHost(webHost)
        await new Promise((resolve, reject) => {
            server.once('error', reject)
            server.listen(configuredPort, bindHost, () => {
                server.removeListener('error', reject)
                const addr = server.address()
                if (addr && typeof addr === 'object') {
                    boundPort = addr.port
                }
                resolve()
            })
        })

        if (heartbeatMs > 0) {
            heartbeatTimer = setInterval(() => {
                for (const res of Array.from(publicSseClients)) {
                    if (!res || res.destroyed || res.writableEnded) {
                        dropSseClient(res)
                        continue
                    }
                    try { res.write(': ping\n\n') } catch (_) { dropSseClient(res) }
                }
            }, heartbeatMs)
            heartbeatTimer.unref?.()
        }

        const bridgeOnly = (config.dataSource || 'auto') === 'bridge'

        if (bridgeOnly && bridgeClient.isEnabled?.()) {
            void pollBridgeServerStatus({ force: true })
            if (bridgeStatusPollMs > 0) {
                bridgeStatusTimer = setInterval(() => {
                    if (closed) return
                    void pollBridgeServerStatus({ force: true })
                }, bridgeStatusPollMs)
                bridgeStatusTimer.unref?.()
            }
            void syncPublicFromBridge()
                .then((res) => {
                    if (!res?.ok) {
                        emitLog('BRIDGE-SYNC', `boot sync skipped (${res?.reason || 'unavailable'})`)
                        return
                    }
                    const parts = Object.entries(res.results || {}).map(([k, v]) => `${k}=${v?.status || 'ok'}${v?.count != null ? `(${v.count})` : ''}`)
                    emitLog('BRIDGE-SYNC', parts.join(' '))
                })
                .catch((err) => emitLog('BRIDGE-SYNC', `boot sync error: ${err?.message || err}`))
        }

        if (config.proxyCheck && !bridgeOnly) {
            await pollProxyOnce()
            if (proxyPollMs > 0) {
                proxyTimer = setInterval(() => { void pollProxyOnce() }, proxyPollMs)
                proxyTimer.unref?.()
            }
        }

        if (!bridgeOnly && (online || authStore.getSettings().guestAutoConnect)) {
            void sessions.connectGuest().catch((err) => emitLog('GUEST', `auto-connect failed: ${err?.message || err}`))
        }

        refreshNextAutoSyncRun(nowFn())
        if (autoSyncTickMs > 0) {
            autoSyncTimer = setInterval(() => {
                if (closed || autoSyncState.running) return
                const cfg = authStore.getSettings().autoSync
                if (!cfg?.enabled) {
                    autoSyncState.nextRunAt = null
                    return
                }
                if (!autoSyncState.nextRunAt) {
                    refreshNextAutoSyncRun(nowFn())
                    return
                }
                const nowMs = (() => {
                    const d = nowFn()
                    return (d instanceof Date ? d : new Date(d)).getTime()
                })()
                if (nowMs >= Date.parse(autoSyncState.nextRunAt)) {
                    void runScheduledAutoSync('cron')
                }
            }, autoSyncTickMs)
            autoSyncTimer.unref?.()
        }

        return { host: webHost, port: boundPort }
    }

    async function close() {
        closed = true
        if (heartbeatTimer) {
            clearInterval(heartbeatTimer)
            heartbeatTimer = null
        }
        if (proxyTimer) {
            clearInterval(proxyTimer)
            proxyTimer = null
        }
        if (bridgeStatusTimer) {
            clearInterval(bridgeStatusTimer)
            bridgeStatusTimer = null
        }
        if (autoSyncTimer) {
            clearInterval(autoSyncTimer)
            autoSyncTimer = null
        }
        for (const res of Array.from(publicSseClients)) {
            try { res.end() } catch (_) {}
            dropSseClient(res)
        }
        sessions.closeAll()
        if (!server.listening) return
        server.closeIdleConnections?.()
        await new Promise((resolve) => server.close(() => resolve()))
    }

    return {
        server,
        start,
        close,
        authStore,
        sessions,
        broadcast: broadcastPublic,
        getStateSnapshot: getPublicStateSnapshot
    }
}

async function main() {
    const args = parseServerArgs(process.argv.slice(2))
    const cfg = loadConfig(process.env, { loadEnv: true })
    if (args.port != null) cfg.webPort = args.port

    const ws = createWebServer({
        config: cfg,
        dev: args.dev,
        allowRemote: args.allowRemote,
        online: args.online,
        warnOnNoAdmin: true,
        logFn: (line) => console.log(line)
    })
    const { host, port } = await ws.start()
    const displayHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
    const snap = ws.getStateSnapshot()
    const settings = ws.authStore.getSettings()
    const userCount = ws.authStore.listUsers().length
    console.log(`${C.dim}------------------------------------------------------------${C.reset}`)
    console.log(`${C.bold}${C.cyan}mc-esgui web server${C.reset}  ${C.green}http://${displayHost}:${port}${C.reset}  ${C.dim}(${args.online ? 'guest auto-connect' : 'offline boot'}${args.dev ? ', dev' : ''})${C.reset}`)
    console.log(formatPrettyLog('BOOT', `auth     admin=${ws.authStore.hasAdmin() ? `${C.green}ok${C.reset}` : `${C.red}MISSING(guest-only)${C.reset}`} users=${userCount} reg=${settings.registrationEnabled ? 'on' : 'off'} maxBots=${settings.maxConcurrentBots}`))
    console.log(formatPrettyLog('BOOT', `guest    bot=${cfg.guest.username} autoConnect=${args.online || settings.guestAutoConnect ? 'on' : 'off'} returnCmd=${cfg.guest.returnCmd}`))
    console.log(formatPrettyLog('BOOT', `autosync enabled=${settings.autoSync?.enabled ? 'on' : 'off'} cron="${settings.autoSync?.cron || '-'}" kinds=${(settings.autoSync?.kinds || []).join(',') || 'none'}`))
    console.log(formatPrettyLog('BOOT', `proxy    ${cfg.host}:${cfg.port} check=${cfg.proxyCheck ? 'on' : 'off'} up=${snap.proxyUp === true ? `${C.green}true${C.reset}` : snap.proxyUp === false ? `${C.red}false${C.reset}` : 'n/a'}`))
    const caTag = cfg.bridge?.caFile ? (fs.existsSync(path.resolve(cfg.bridge.caFile)) ? 'ok' : 'missing') : 'default'
    console.log(formatPrettyLog('BOOT', `bridge   enabled=${cfg.bridge?.enabled ? 'on' : 'off'} source=${cfg.dataSource || 'auto'} scheme=${cfg.bridge?.authScheme || 'v1'} keyId=${cfg.bridge?.keyId || 'k1'} url=${cfg.bridge?.url ? 'ok' : 'missing'} secret=${cfg.bridge?.secret ? 'ok' : 'missing'} ca=${caTag} timeout=${cfg.bridge?.timeoutMs ?? 8000}ms`))
    console.log(formatPrettyLog('BOOT', `network  trustedHosts=${cfg.webTrustedHosts?.length ? cfg.webTrustedHosts.join(',') : 'none'} trustCf=${cfg.webTrustCf ? 'on' : 'off'}`))
    console.log(formatPrettyLog('BOOT', `data     shop=${snap.counts.shop} jobs=${snap.counts.jobs} quests=${snap.counts.quests} leaderboard=${snap.counts.leaderboard}`))
    console.log(`${C.dim}------------------------------------------------------------${C.reset}`)

    const shutdown = async () => {
        await ws.close()
        process.exit(0)
    }
    process.once('SIGINT', () => { void shutdown() })
    process.once('SIGTERM', () => { void shutdown() })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((err) => {
        console.error(err?.message || err)
        process.exit(1)
    })
}
