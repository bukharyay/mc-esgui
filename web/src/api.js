const CACHE_PREFIX = 'mc_esgui_cache_'
const PRIVATE_CACHE_KEYS = [
    'riwayat', 'quests', 'jobs',
    'rank_true', 'rank_false',
    'arbitrage_true_true', 'arbitrage_false_true',
    'arbitrage_true_false', 'arbitrage_false_false'
]
let activeCacheScope = 'guest'

export function setCacheScope(scope) {
    activeCacheScope = scope && String(scope).trim() ? String(scope).trim() : 'guest'
}

export function clearPrivateCache(scope = null) {
    try {
        const toRemove = []
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i)
            if (!k || !k.startsWith(CACHE_PREFIX)) continue
            if (scope) {
                if (k.startsWith(`${CACHE_PREFIX}${scope}_`)) toRemove.push(k)
            } else if (PRIVATE_CACHE_KEYS.some((p) => k.endsWith(`_${p}`))) {
                toRemove.push(k)
            }
        }
        for (const k of toRemove) localStorage.removeItem(k)
    } catch (_) {
        // Ignore storage access errors
    }
}

export async function fetchJson(url, options = {}) {
    const res = await fetch(url, {
        credentials: 'same-origin',
        cache: 'no-store',
        ...options,
        headers: {
            Accept: 'application/json',
            ...(options.headers || {})
        }
    })
    let body = null
    try {
        body = await res.json()
    } catch (_) {
        body = null
    }
    if (!res.ok) {
        const err = new Error(body?.message || `HTTP ${res.status}`)
        err.status = res.status
        err.payload = body
        throw err
    }
    return body
}

function scopedKey(key, scope = activeCacheScope) {
    return `${CACHE_PREFIX}${scope}_${key}`
}

function readCache(key, scope = activeCacheScope) {
    try {
        const raw = localStorage.getItem(scopedKey(key, scope))
        if (!raw) return null
        return JSON.parse(raw)
    } catch (_) {
        return null
    }
}

function writeCache(key, data, scope = activeCacheScope) {
    try {
        localStorage.setItem(scopedKey(key, scope), JSON.stringify(data))
    } catch (_) {
        // Ignore storage quota errors
    }
}

export async function fetchCachedDataset(key, url, options = {}) {
    const scope = activeCacheScope
    try {
        const data = await fetchJson(url, options)
        if (scope === activeCacheScope) {
            writeCache(key, data, scope)
        }
        return { data, offline: false }
    } catch (err) {
        if (err?.name === 'AbortError') throw err
        if (err.status === 401 || err.status === 403) throw err
        const cached = readCache(key, scope)
        if (cached != null) {
            return { data: cached, offline: true, error: err }
        }
        throw err
    }
}

function sendJson(method, url, body) {
    const hasBody = body !== undefined
    return fetchJson(url, {
        method,
        headers: hasBody ? { 'Content-Type': 'application/json' } : {},
        body: hasBody ? JSON.stringify(body) : undefined
    })
}

export const postJson = (url, body) => sendJson('POST', url, body)
export const patchJson = (url, body) => sendJson('PATCH', url, body)
export const deleteJson = (url, body) => sendJson('DELETE', url, body)

export function subscribeEvents(handlers = {}) {
    if (typeof EventSource === 'undefined') return () => {}
    const source = new EventSource('/api/events', { withCredentials: true })
    const listen = (event, fn) => {
        if (!fn) return
        source.addEventListener(event, (ev) => {
            try {
                fn(JSON.parse(ev.data))
            } catch (_) {}
        })
    }
    listen('state', handlers.onState)
    listen('public_state', handlers.onPublicState)
    listen('chat', handlers.onChat)
    listen('sync_log', handlers.onSyncLog)
    listen('dataset_updated', handlers.onDatasetUpdated)
    listen('admin_users_updated', handlers.onAdminUsersUpdated)
    source.onopen = () => handlers.onOpen?.()
    source.onerror = () => handlers.onError?.()
    return () => source.close()
}
