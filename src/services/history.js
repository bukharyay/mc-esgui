import fs from 'node:fs'
import path from 'node:path'
import { readJsonSafe, writeJsonAtomic } from '../fsUtil.js'

const SNAPSHOT_RE = /^shop_(\d{8}T\d{6}Z)(?:-(\d+))?\.json$/

function compareSnapshotNames(a, b) {
    const ma = a.match(SNAPSHOT_RE)
    const mb = b.match(SNAPSHOT_RE)
    if (!ma || !mb) return a.localeCompare(b)
    if (ma[1] !== mb[1]) return ma[1].localeCompare(mb[1])
    const sa = ma[2] ? Number(ma[2]) : 0
    const sb = mb[2] ? Number(mb[2]) : 0
    return sa - sb
}

function formatTimestamp(date) {
    const pad = (n) => String(n).padStart(2, '0')
    return (
        `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
        `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
    )
}

function listSnapshotFiles(historyDir) {
    try {
        return fs.readdirSync(historyDir)
            .filter((name) => SNAPSHOT_RE.test(name))
            .sort(compareSnapshotNames)
    } catch (_) {
        return []
    }
}

export function makeShopItemKeys(items = []) {
    const order = items.map((item, idx) => ({
        idx,
        base: `${item?.path ?? ''}|${item?.id ?? ''}|${item?.displayName ?? ''}`,
        page: Number.isFinite(item?.page) ? item.page : 1,
        slot: Number.isFinite(item?.slot) ? item.slot : idx
    }))
    order.sort((a, b) => {
        if (a.base !== b.base) return a.base.localeCompare(b.base)
        if (a.page !== b.page) return a.page - b.page
        if (a.slot !== b.slot) return a.slot - b.slot
        return a.idx - b.idx
    })
    const keys = new Array(items.length)
    const counts = new Map()
    for (const entry of order) {
        const n = (counts.get(entry.base) || 0) + 1
        counts.set(entry.base, n)
        keys[entry.idx] = n === 1 ? entry.base : `${entry.base}#${n}`
    }
    return keys
}

export function buildShopSnapshot(normalized = [], capturedAt = new Date().toISOString()) {
    const keys = makeShopItemKeys(normalized)
    const items = {}
    for (let i = 0; i < normalized.length; i++) {
        const it = normalized[i]
        items[keys[i]] = {
            id: it.id,
            path: it.path,
            displayName: it.displayName,
            buy_unit: it.buy_unit ?? null,
            sell_unit: it.sell_unit ?? null
        }
    }
    return {
        captured_at: capturedAt,
        items
    }
}

function snapshotsMatch(snapshot, normalized = []) {
    if (!snapshot || typeof snapshot.items !== 'object' || snapshot.items == null) return false
    const keys = makeShopItemKeys(normalized)
    const snapKeys = Object.keys(snapshot.items)
    if (snapKeys.length !== keys.length) return false
    for (let i = 0; i < keys.length; i++) {
        const prev = snapshot.items[keys[i]]
        const curr = normalized[i]
        if (!prev) return false
        if ((prev.buy_unit ?? null) !== (curr.buy_unit ?? null)) return false
        if ((prev.sell_unit ?? null) !== (curr.sell_unit ?? null)) return false
    }
    return true
}

export function loadPreviousShopSnapshot(historyDir, currentNormalized = []) {
    const files = listSnapshotFiles(historyDir)
    if (files.length === 0) return null

    const valid = []
    for (let i = files.length - 1; i >= 0 && valid.length < 2; i--) {
        const snap = readJsonSafe(path.join(historyDir, files[i]), null)
        if (snap && typeof snap === 'object' && snap.items && typeof snap.items === 'object') {
            valid.push(snap)
        }
    }
    if (valid.length === 0) return null
    if (!snapshotsMatch(valid[0], currentNormalized)) {
        return valid[0]
    }
    return valid[1] ?? null
}

export function loadLatestShopSnapshotTime(historyDir) {
    const files = listSnapshotFiles(historyDir)
    for (let i = files.length - 1; i >= 0; i--) {
        const snap = readJsonSafe(path.join(historyDir, files[i]), null)
        if (snap && typeof snap === 'object' && typeof snap.captured_at === 'string' && snap.captured_at) {
            return snap.captured_at
        }
    }
    return null
}

export function saveShopSnapshot(historyDir, normalized = [], { maxKeep = 30, now = new Date() } = {}) {
    fs.mkdirSync(historyDir, { recursive: true })
    const existing = listSnapshotFiles(historyDir)
    const prevSnapshot = existing.length
        ? readJsonSafe(path.join(historyDir, existing[existing.length - 1]), null)
        : null

    const stamp = formatTimestamp(now)
    let maxSeqForStamp = -1
    for (const name of existing) {
        const m = name.match(SNAPSHOT_RE)
        if (m && m[1] === stamp) {
            const s = m[2] ? Number(m[2]) : 0
            if (s > maxSeqForStamp) maxSeqForStamp = s
        }
    }
    const nextSeq = maxSeqForStamp + 1
    const filename = nextSeq === 0
        ? `shop_${stamp}.json`
        : `shop_${stamp}-${String(nextSeq).padStart(3, '0')}.json`
    const filePath = path.join(historyDir, filename)

    const snapshot = buildShopSnapshot(normalized, now.toISOString())
    writeJsonAtomic(filePath, snapshot)

    const updated = listSnapshotFiles(historyDir)
    if (maxKeep > 0 && updated.length > maxKeep) {
        const removeCount = updated.length - maxKeep
        for (let i = 0; i < removeCount; i++) {
            try { fs.unlinkSync(path.join(historyDir, updated[i])) } catch (_) {}
        }
    }

    return { filePath, snapshot, prevSnapshot }
}

function roundNum(val, decimals) {
    const factor = 10 ** decimals
    const rounded = Math.round(val * factor) / factor
    return rounded === 0 ? 0 : rounded
}

function computeFieldDelta(curr, prev) {
    if (curr == null || prev == null) {
        return { delta: null, pct: null }
    }
    const delta = roundNum(curr - prev, 4)
    const pct = prev > 0 ? roundNum(((curr - prev) / prev) * 100, 1) : null
    return { delta, pct }
}

export function computePriceDeltas(currentNormalized = [], prevSnapshot = null) {
    const deltas = new Map()
    const keys = makeShopItemKeys(currentNormalized)
    const prevItems = prevSnapshot?.items || null

    for (let i = 0; i < currentNormalized.length; i++) {
        const key = keys[i]
        const curr = currentNormalized[i]
        if (!prevItems) {
            deltas.set(key, {
                buy_delta: null,
                sell_delta: null,
                buy_pct: null,
                sell_pct: null,
                is_new: false
            })
            continue
        }
        const prev = prevItems[key]
        if (!prev) {
            deltas.set(key, {
                buy_delta: null,
                sell_delta: null,
                buy_pct: null,
                sell_pct: null,
                is_new: true
            })
            continue
        }
        const buy = computeFieldDelta(curr.buy_unit ?? null, prev.buy_unit ?? null)
        const sell = computeFieldDelta(curr.sell_unit ?? null, prev.sell_unit ?? null)
        deltas.set(key, {
            buy_delta: buy.delta,
            sell_delta: sell.delta,
            buy_pct: buy.pct,
            sell_pct: sell.pct,
            is_new: false
        })
    }

    return deltas
}

export function loadItemPriceSeries(historyDir, key, maxPoints = 30) {
    if (!historyDir || !key || maxPoints <= 0) return []
    const files = listSnapshotFiles(historyDir)
    if (files.length === 0) return []

    const points = []
    for (let i = files.length - 1; i >= 0 && points.length < maxPoints; i--) {
        const snap = readJsonSafe(path.join(historyDir, files[i]), null)
        if (!snap || typeof snap !== 'object' || !snap.items || typeof snap.items !== 'object' || Array.isArray(snap.items)) continue
        if (!Object.hasOwn(snap.items, key)) continue
        const item = snap.items[key]
        if (!item || typeof item !== 'object') continue
        points.push({
            captured_at: typeof snap.captured_at === 'string' ? snap.captured_at : files[i],
            buy_unit: typeof item.buy_unit === 'number' && Number.isFinite(item.buy_unit) ? item.buy_unit : null,
            sell_unit: typeof item.sell_unit === 'number' && Number.isFinite(item.sell_unit) ? item.sell_unit : null
        })
    }

    points.reverse()
    return points
}
