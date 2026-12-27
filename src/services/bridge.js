import crypto from 'node:crypto'
import fs from 'node:fs'
import https from 'node:https'
import path from 'node:path'
import zlib from 'node:zlib'
import { readJsonSafe, writeJsonAtomic } from '../fsUtil.js'

export const BRIDGE_MAX_LINES = 54
export const BRIDGE_MAX_QTY_PER_LINE = 2304
export const BRIDGE_MAX_ORDERS_SAVED = 50
const DEFAULT_MAX_SLIPPAGE_PCT = 1.0

export function rfc3986Encode(value) {
    return encodeURIComponent(String(value ?? ''))
        .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
        .replace(/%[0-9a-f]{2}/g, (m) => m.toUpperCase())
}

export function buildCanonicalQuery(query = {}) {
    if (!query || typeof query !== 'object') return ''
    const pairs = []
    for (const [k, v] of Object.entries(query)) {
        if (v == null || v === '') continue
        pairs.push([rfc3986Encode(k), rfc3986Encode(v)])
    }
    pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)))
    return pairs.map(([k, v]) => `${k}=${v}`).join('&')
}

export function buildCanonicalRequest({
    method = 'GET',
    path: reqPath = '/',
    query = {},
    timestamp = '',
    nonce = '',
    rawBody = ''
} = {}) {
    const bodyHash = crypto.createHash('sha256').update(typeof rawBody === 'string' ? rawBody : '', 'utf8').digest('hex')
    const canonicalQuery = typeof query === 'string' ? query : buildCanonicalQuery(query)
    return [
        String(method || 'GET').toUpperCase(),
        String(reqPath || '/'),
        canonicalQuery,
        String(timestamp),
        String(nonce),
        bodyHash
    ].join('\n')
}

export function signBridgeHeadersV2({
    secret,
    keyId = 'k1',
    method = 'GET',
    path: reqPath = '/',
    query = {},
    rawBody = '',
    timestamp = String(Math.floor(Date.now() / 1000)),
    nonce = crypto.randomBytes(16).toString('hex').toLowerCase(),
    idempotencyKey = null,
    pairToken = null
} = {}) {
    const m = String(method || 'GET').toUpperCase()
    const ts = String(timestamp)
    const n = String(nonce).toLowerCase()
    const bodyStr = typeof rawBody === 'string' ? rawBody : ''
    const canonical = buildCanonicalRequest({
        method: m,
        path: reqPath,
        query,
        timestamp: ts,
        nonce: n,
        rawBody: bodyStr
    })
    const signature = crypto
        .createHmac('sha256', Buffer.from(String(secret || ''), 'utf8'))
        .update(Buffer.from(canonical, 'utf8'))
        .digest('hex')
    const headers = {
        'X-Bridge-Key-Id': String(keyId || 'k1'),
        'X-Bridge-Timestamp': ts,
        'X-Bridge-Nonce': n,
        'X-Bridge-Signature': signature,
        'Accept-Encoding': 'gzip'
    }
    if (m !== 'GET' && m !== 'HEAD' && bodyStr.length > 0) {
        headers['Content-Type'] = 'application/json'
    }
    if (idempotencyKey) {
        headers['Idempotency-Key'] = String(idempotencyKey)
    }
    if (pairToken) {
        headers['X-Bridge-Pair-Token'] = String(pairToken)
    }
    return headers
}

export function shouldUseBridge({ dataSource = 'auto', bridgeEnabled = false, capability = false } = {}) {
    if (dataSource === 'bot') return false
    return Boolean(bridgeEnabled && capability)
}

export function signBridgeHeaders({
    secret,
    rawBody = '',
    timestamp = String(Math.floor(Date.now() / 1000)),
    nonce = crypto.randomBytes(16).toString('hex'),
    idempotencyKey = null
} = {}) {
    const bodyStr = typeof rawBody === 'string' ? rawBody : ''
    const ts = String(timestamp)
    const n = String(nonce)
    const signature = crypto
        .createHmac('sha256', String(secret || ''))
        .update(`${ts}.${n}.${bodyStr}`)
        .digest('hex')
    const headers = {
        'Content-Type': 'application/json',
        'X-Bridge-Timestamp': ts,
        'X-Bridge-Nonce': n,
        'X-Bridge-Signature': signature
    }
    if (idempotencyKey) {
        headers['Idempotency-Key'] = String(idempotencyKey)
    }
    return headers
}

function findShopMatch(reqItem, shopNormalized = []) {
    const id = String(reqItem?.id || '').trim()
    const displayName = String(reqItem?.displayName || '').trim()
    const shopPath = String(reqItem?.shopPath || reqItem?.path || '').trim()
    if (!id) return null

    if (displayName && shopPath) {
        const exact = shopNormalized.find((s) => (
            s && s.id === id && s.displayName === displayName && s.path === shopPath
        ))
        if (exact) return exact
    }
    if (shopPath) {
        const byPath = shopNormalized.filter((s) => s && s.id === id && s.path === shopPath)
        if (byPath.length === 1) return byPath[0]
    }
    if (displayName) {
        const byName = shopNormalized.filter((s) => s && s.id === id && s.displayName === displayName)
        if (byName.length === 1) return byName[0]
    }
    const byId = shopNormalized.filter((s) => s && s.id === id)
    return byId.length === 1 ? byId[0] : null
}

export function formatEnchantEntry(entry) {
    if (!entry) return ''
    if (typeof entry === 'string') {
        const s = entry.trim()
        if (!s || /^\[object\s+[^\]]+\]$/i.test(s)) return ''
        return s.replace(/^minecraft:/i, '').replace(/_/g, ' ')
    }
    if (typeof entry === 'object') {
        const rawName = entry.name ?? entry.id ?? entry.key ?? entry.enchantment ?? entry.enchant ?? entry.type ?? entry.label ?? entry.title ?? ''
        const cleanName = String(rawName || '').trim().replace(/^minecraft:/i, '').replace(/_/g, ' ')
        const rawLvl = entry.level ?? entry.lvl ?? entry.rank ?? entry.value
        if (cleanName && !/^\[object\s+[^\]]+\]$/i.test(cleanName)) {
            return rawLvl != null && rawLvl !== '' && typeof rawLvl !== 'object'
                ? `${cleanName} ${rawLvl}`
                : cleanName
        }
        const pairs = Object.entries(entry)
            .filter(([, v]) => v != null && v !== '' && typeof v !== 'object')
            .map(([k, v]) => `${k.replace(/_/g, ' ')} ${String(v).replace(/^minecraft:/i, '').replace(/_/g, ' ')}`)
        return pairs.join(' ')
    }
    return ''
}

export function validateBridgeOrderRequest(body = {}, shopNormalized = []) {
    const side = String(body?.side || '').trim().toLowerCase()
    if (side !== 'buy' && side !== 'sell') {
        return { ok: false, reason: 'invalid-order', message: 'Order side must be "buy" or "sell".' }
    }
    const rawItems = Array.isArray(body?.items) ? body.items : []
    if (rawItems.length === 0) {
        return { ok: false, reason: 'invalid-order', message: 'Cart cannot be empty.' }
    }
    if (rawItems.length > BRIDGE_MAX_LINES) {
        return { ok: false, reason: 'invalid-order', message: `Order exceeds maximum of ${BRIDGE_MAX_LINES} lines.` }
    }

    const items = []
    let estimatedTotal = 0
    for (const raw of rawItems) {
        const qty = Number(raw?.qty)
        if (!Number.isInteger(qty) || qty < 1 || qty > BRIDGE_MAX_QTY_PER_LINE) {
            return {
                ok: false,
                reason: 'invalid-order',
                message: `Quantity must be an integer between 1 and ${BRIDGE_MAX_QTY_PER_LINE}.`
            }
        }
        const match = findShopMatch(raw, shopNormalized)
        if (!match) {
            return {
                ok: false,
                reason: 'invalid-order',
                message: `Item "${raw?.displayName || raw?.id || 'unknown'}" not found or ambiguous in shop catalog.`
            }
        }
        const unitPrice = side === 'buy' ? match.buy_unit : match.sell_unit
        const allowed = side === 'buy' ? (match.buyable !== false && unitPrice != null) : (match.sellable !== false && unitPrice != null)
        if (!allowed || !Number.isFinite(unitPrice) || unitPrice < 0) {
            return {
                ok: false,
                reason: 'invalid-order',
                message: `Item "${match.displayName || match.id}" cannot be ${side === 'buy' ? 'bought' : 'sold'}.`
            }
        }
        items.push({
            id: match.id,
            displayName: String(match.displayName || match.id),
            qty,
            shopPath: String(match.path || ''),
            expectedUnitPrice: unitPrice
        })
        estimatedTotal += unitPrice * qty
    }

    const rawSlippage = Number(body?.maxSlippagePct)
    const maxSlippagePct = Number.isFinite(rawSlippage) && rawSlippage >= 0 && rawSlippage <= 20
        ? Number(rawSlippage.toFixed(2))
        : DEFAULT_MAX_SLIPPAGE_PCT
    const deliverIfOffline = side === 'buy' ? (body?.deliverIfOffline !== false) : false

    return {
        ok: true,
        side,
        items,
        maxSlippagePct,
        deliverIfOffline,
        estimatedTotal: Number(estimatedTotal.toFixed(2))
    }
}

function createHttpsCaFetch(caBuffer) {
    return (fullUrl, { method = 'GET', headers = {}, body, signal } = {}) => new Promise((resolve, reject) => {
        let u
        try {
            u = new URL(fullUrl)
        } catch (err) {
            reject(err)
            return
        }
        const reqHeaders = { ...headers }
        if (body != null && reqHeaders['Content-Length'] == null && reqHeaders['content-length'] == null) {
            reqHeaders['Content-Length'] = Buffer.byteLength(body, 'utf8')
        }
        const req = https.request({
            protocol: u.protocol,
            hostname: u.hostname,
            port: u.port || 443,
            path: `${u.pathname}${u.search}`,
            method,
            headers: reqHeaders,
            ca: caBuffer,
            rejectUnauthorized: true
        }, (res) => {
            const chunks = []
            res.on('data', (chunk) => chunks.push(chunk))
            res.on('end', () => {
                let raw = Buffer.concat(chunks)
                const enc = String(res.headers['content-encoding'] || '').trim().toLowerCase()
                try {
                    if (enc === 'gzip') raw = zlib.gunzipSync(raw)
                    else if (enc === 'deflate') raw = zlib.inflateSync(raw)
                    else if (enc === 'br') raw = zlib.brotliDecompressSync(raw)
                } catch (err) {
                    reject(err)
                    return
                }
                const status = res.statusCode || 500
                const text = raw.toString('utf8')
                resolve({
                    status,
                    ok: status >= 200 && status < 300,
                    headers: { get: (name) => res.headers[String(name || '').toLowerCase()] ?? null },
                    json: async () => JSON.parse(text)
                })
            })
        })
        const onAbort = () => {
            const err = new Error('The operation was aborted.')
            err.name = 'AbortError'
            req.destroy(err)
        }
        if (signal) {
            if (signal.aborted) {
                onAbort()
                return
            }
            signal.addEventListener('abort', onAbort, { once: true })
        }
        req.on('error', (err) => {
            signal?.removeEventListener?.('abort', onAbort)
            reject(err)
        })
        req.on('close', () => {
            signal?.removeEventListener?.('abort', onAbort)
        })
        if (body != null) req.write(body)
        req.end()
    })
}

export function createBridgeClient({ config = {}, fetchFn = null } = {}) {
    const baseUrl = String(config?.url || '').trim().replace(/\/+$/, '')
    const secret = String(config?.secret || '').trim()
    const keyId = String(config?.keyId || 'k1').trim() || 'k1'
    const authScheme = String(config?.authScheme || 'v1').trim().toLowerCase() === 'v2' ? 'v2' : 'v1'
    const timeoutMs = Number.isFinite(config?.timeoutMs) && config.timeoutMs >= 1000 ? config.timeoutMs : 8000
    const caFile = String(config?.caFile || '').trim()
    const enabled = Boolean(config?.enabled && baseUrl && secret)

    let activeFetch = fetchFn
    let caError = null
    if (!activeFetch) {
        if (enabled && baseUrl.startsWith('https://') && caFile) {
            try {
                const caBuf = fs.readFileSync(path.resolve(caFile))
                activeFetch = createHttpsCaFetch(caBuf)
            } catch (_) {
                caError = 'Bridge CA certificate file could not be read.'
            }
        } else {
            activeFetch = globalThis.fetch
        }
    }

    async function request(method, pathname, { query = {}, rawBody = '', idempotencyKey = null, pairToken = null, etag = null } = {}) {
        if (!enabled) {
            return { ok: false, status: 503, reason: 'bridge-disabled', message: 'Bridge integration is not enabled.' }
        }
        if (caError) {
            return { ok: false, status: 503, reason: 'bridge-ca-error', message: caError }
        }
        if (typeof activeFetch !== 'function') {
            return { ok: false, status: 503, reason: 'shop-unavailable', message: 'Fetch runtime unavailable.' }
        }
        const upperMethod = String(method || 'GET').toUpperCase()
        const canonicalQuery = buildCanonicalQuery(query)
        const headers = authScheme === 'v2'
            ? signBridgeHeadersV2({
                secret,
                keyId,
                method: upperMethod,
                path: pathname,
                query: canonicalQuery,
                rawBody,
                idempotencyKey,
                pairToken
            })
            : signBridgeHeaders({ secret, rawBody, idempotencyKey })
        if (authScheme !== 'v2' && pairToken) {
            headers['X-Bridge-Pair-Token'] = String(pairToken)
        }
        if (etag) {
            headers['If-None-Match'] = String(etag)
        }
        const fullUrl = canonicalQuery ? `${baseUrl}${pathname}?${canonicalQuery}` : `${baseUrl}${pathname}`
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
            const res = await activeFetch(fullUrl, {
                method: upperMethod,
                headers,
                body: upperMethod === 'GET' ? undefined : rawBody,
                signal: controller.signal
            })
            const resEtag = res.headers?.get?.('etag') || null
            const retryAfterRaw = res.headers?.get?.('retry-after')
            const retryAfterSec = retryAfterRaw != null && Number.isFinite(Number(retryAfterRaw)) ? Number(retryAfterRaw) : null
            if (res.status === 304) {
                return { ok: true, status: 304, notModified: true, etag: resEtag || etag || null, data: null }
            }
            let data = null
            try {
                data = await res.json()
            } catch (_) {
                data = null
            }
            if (!res.ok || data?.ok === false) {
                return {
                    ok: false,
                    status: res.status || 503,
                    reason: data?.reason || 'shop-unavailable',
                    message: data?.message || `Bridge returned HTTP ${res.status}`,
                    ...(retryAfterSec != null ? { retryAfterSec } : {}),
                    data: data || null
                }
            }
            return { ok: true, status: res.status, ...(resEtag ? { etag: resEtag } : {}), data }
        } catch (err) {
            const isAbort = err?.name === 'AbortError'
            return {
                ok: false,
                status: 503,
                reason: 'shop-unavailable',
                retryable: upperMethod === 'POST',
                message: isAbort
                    ? 'Bridge request timed out. Check order status before retrying.'
                    : 'Bridge server is unreachable.'
            }
        } finally {
            clearTimeout(timer)
        }
    }

    return {
        isEnabled: () => enabled,
        getAuthScheme: () => authScheme,
        async health() {
            const res = await request('GET', '/bridge/health')
            if (!res.ok) return res
            return {
                ok: true,
                apiVersion: Number.isInteger(res.data?.apiVersion) ? res.data.apiVersion : 1,
                serverVersion: res.data?.serverVersion || '',
                shopPlugin: res.data?.shopPlugin || '',
                supportsOfflineDelivery: Boolean(res.data?.supportsOfflineDelivery),
                capabilities: res.data?.capabilities && typeof res.data.capabilities === 'object' ? { ...res.data.capabilities } : null
            }
        },
        async getPlayer(mcUsername) {
            const name = String(mcUsername || '').trim()
            if (!name) {
                return { ok: false, status: 400, reason: 'invalid-player', message: 'Minecraft username is required.' }
            }
            const res = await request('GET', `/bridge/player/${encodeURIComponent(name)}`)
            if (!res.ok) return res
            const online = Boolean(res.data?.online)
            return {
                ok: true,
                mcUsername: res.data?.mcUsername || name,
                online,
                balance: Number.isFinite(Number(res.data?.balance)) ? Number(res.data.balance) : null,
                freeSlots: online && Number.isFinite(Number(res.data?.freeSlots)) ? Number(res.data.freeSlots) : null
            }
        },
        async getPlayerInventory(mcUsername) {
            const name = String(mcUsername || '').trim()
            if (!name) {
                return { ok: false, status: 400, reason: 'invalid-player', message: 'Minecraft username is required.' }
            }
            const res = await request('GET', `/bridge/player/${encodeURIComponent(name)}/inventory`)
            if (!res.ok) return res
            const online = Boolean(res.data?.online)
            const rawItems = Array.isArray(res.data?.items) ? res.data.items : []
            const items = rawItems
                .filter((it) => it && it.id)
                .map((it) => ({
                    slot: Number.isInteger(it.slot) ? it.slot : -1,
                    id: String(it.id),
                    displayName: String(it.displayName || it.id),
                    count: Number.isFinite(Number(it.count)) && Number(it.count) > 0 ? Math.floor(Number(it.count)) : 1,
                    enchants: Array.isArray(it.enchants) ? it.enchants.map(formatEnchantEntry).filter(Boolean) : []
                }))
                .sort((a, b) => a.slot - b.slot)
            return {
                ok: true,
                mcUsername: res.data?.mcUsername || name,
                online,
                freeSlots: online && Number.isFinite(Number(res.data?.freeSlots)) ? Number(res.data.freeSlots) : null,
                items
            }
        },
        async requestLink({ mcUsername, ttlSeconds = 300, idempotencyKey = crypto.randomUUID() } = {}) {
            const name = String(mcUsername || '').trim()
            if (!name) {
                return { ok: false, status: 400, reason: 'invalid-request', message: 'Minecraft username is required.' }
            }
            const ttl = Math.min(600, Math.max(60, Math.round(Number(ttlSeconds) || 300)))
            const rawBody = JSON.stringify({ mcUsername: name, ttlSeconds: ttl })
            return request('POST', '/bridge/link/request', { rawBody, idempotencyKey })
        },
        async getLinkStatus({ code, pairToken } = {}) {
            const cleanCode = String(code || '').trim().toUpperCase()
            const token = String(pairToken || '').trim()
            if (!cleanCode || !token) {
                return { ok: false, status: 400, reason: 'invalid-request', message: 'Pairing code and pairToken are required.' }
            }
            return request('GET', `/bridge/link/${encodeURIComponent(cleanCode)}`, { pairToken: token })
        },
        async getPlayerJobs(mcUsername) {
            const name = String(mcUsername || '').trim()
            if (!name) {
                return { ok: false, status: 400, reason: 'invalid-player', message: 'Minecraft username is required.' }
            }
            return request('GET', `/bridge/player/${encodeURIComponent(name)}/jobs`)
        },
        async getPlayerQuests(mcUsername) {
            const name = String(mcUsername || '').trim()
            if (!name) {
                return { ok: false, status: 400, reason: 'invalid-player', message: 'Minecraft username is required.' }
            }
            return request('GET', `/bridge/player/${encodeURIComponent(name)}/quests`)
        },
        async getPlayerRiwayat(mcUsername, { limit = 100, cursor = null, since = null } = {}) {
            const name = String(mcUsername || '').trim()
            if (!name) {
                return { ok: false, status: 400, reason: 'invalid-player', message: 'Minecraft username is required.' }
            }
            if (cursor && since) {
                return { ok: false, status: 400, reason: 'invalid-request', message: 'Cannot pass cursor and since together.' }
            }
            const safeLimit = Math.min(500, Math.max(1, Math.round(Number(limit) || 100)))
            const query = { limit: safeLimit }
            if (cursor) query.cursor = String(cursor)
            if (since) query.since = String(since)
            return request('GET', `/bridge/player/${encodeURIComponent(name)}/riwayat`, { query })
        },
        async getShopCatalog({ etag = null } = {}) {
            return request('GET', '/bridge/shop', { etag })
        },
        async getJobsCatalog() {
            return request('GET', '/bridge/jobs')
        },
        async getServerQuests() {
            return request('GET', '/bridge/quests')
        },
        async getLeaderboard({ type = 'all', job = null, limit = 25 } = {}) {
            const safeType = type === 'baltop' || type === 'jobs' ? type : 'all'
            const safeLimit = Math.min(100, Math.max(1, Math.round(Number(limit) || 25)))
            const query = { type: safeType, limit: safeLimit }
            if (safeType === 'jobs' && job) query.job = String(job).trim().toLowerCase()
            return request('GET', '/bridge/leaderboard', { query })
        },
        async getServerStatus() {
            return request('GET', '/bridge/server/status')
        },
        async submitOrder({ idempotencyKey, rawBody }) {
            if (!enabled) {
                return { ok: false, status: 503, reason: 'bridge-disabled', message: 'Bridge integration is not enabled.' }
            }
            if (!idempotencyKey || typeof rawBody !== 'string' || !rawBody) {
                return { ok: false, status: 400, reason: 'invalid-order', message: 'Missing order body or idempotency key.' }
            }
            return request('POST', '/bridge/orders', { rawBody, idempotencyKey })
        }
    }
}

export function loadUserOrders(filePath) {
    const data = readJsonSafe(filePath, [])
    return Array.isArray(data) ? data : []
}

export function appendUserOrder(filePath, receipt, maxKeep = BRIDGE_MAX_ORDERS_SAVED) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    const existing = loadUserOrders(filePath)
    const filtered = receipt?.orderId
        ? existing.filter((o) => o?.orderId !== receipt.orderId)
        : existing
    const next = [receipt, ...filtered].slice(0, Math.max(1, maxKeep))
    writeJsonAtomic(filePath, next)
    return next
}
