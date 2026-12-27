import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR, dataPath } from '../storage.js'

export const DEFAULT_SESSION_LOCK_PATH = dataPath('.mc_session.lock')
const REAP_STALE_MS = 5000

export function sessionLockPathForUser(username, baseDir = DATA_DIR) {
    const raw = String(username || '').trim().toLowerCase()
    if (!raw) return path.join(baseDir, '.mc_session.lock')
    const isDot = raw.startsWith('.')
    const body = raw.replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'user'
    const safe = isDot ? `dot_${body}` : body
    return path.join(baseDir, 'locks', `${safe}.lock`)
}

export function isPidAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false
    try {
        process.kill(pid, 0)
        return true
    } catch (err) {
        return err?.code === 'EPERM'
    }
}

function readLockFile(lockPath) {
    try {
        const raw = fs.readFileSync(lockPath, 'utf8')
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object') return null
        return parsed
    } catch (_) {
        return null
    }
}

function safeUnlink(filePath) {
    try {
        fs.unlinkSync(filePath)
    } catch (err) {
        if (err?.code !== 'ENOENT') throw err
    }
}

function tryAcquireReapGuard(reapPath, nowMs) {
    for (let i = 0; i < 2; i++) {
        let fd = null
        try {
            fd = fs.openSync(reapPath, 'wx')
            fs.writeFileSync(fd, String(process.pid), 'utf8')
            return true
        } catch (err) {
            if (err?.code !== 'EEXIST') return false
            try {
                const st = fs.statSync(reapPath)
                if (nowMs - st.mtimeMs > REAP_STALE_MS) {
                    safeUnlink(reapPath)
                    continue
                }
            } catch (_) {
                continue
            }
            return false
        } finally {
            if (fd !== null) {
                try { fs.closeSync(fd) } catch (_) {}
            }
        }
    }
    return false
}

export function checkSessionLock(lockPath, { username, pid = process.pid, instanceId = '', isPidAliveFn = isPidAlive } = {}) {
    if (!lockPath || !fs.existsSync(lockPath)) return { ok: true }
    const holder = readLockFile(lockPath)
    if (!holder || !isPidAliveFn(holder.pid)) return { ok: true }
    const sameUser = String(holder.username || '').toLowerCase() === String(username || '').toLowerCase()
    if (holder.pid === pid) {
        if (sameUser && instanceId && holder.instanceId && holder.instanceId !== instanceId) {
            return { ok: false, reason: 'session-locked', holder }
        }
        return { ok: true }
    }
    if (sameUser) {
        return { ok: false, reason: 'session-locked', holder }
    }
    return { ok: true }
}

export function acquireSessionLock(lockPath, {
    username,
    source = 'cli',
    pid = process.pid,
    instanceId = '',
    now = new Date(),
    isPidAliveFn = isPidAlive
} = {}) {
    if (!lockPath) return { ok: true, owns: false }
    const dir = path.dirname(lockPath)
    fs.mkdirSync(dir, { recursive: true })
    const nowDate = now instanceof Date ? now : new Date(now)
    const nowMs = nowDate.getTime()
    const payloadObj = {
        pid,
        source,
        username: String(username || ''),
        acquired_at: nowDate.toISOString()
    }
    if (instanceId) payloadObj.instanceId = String(instanceId)
    const payload = JSON.stringify(payloadObj)

    const tmpPath = `${lockPath}.${pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
    const reapPath = `${lockPath}.reaping`
    fs.writeFileSync(tmpPath, payload, 'utf8')

    try {
        for (let attempt = 0; attempt <= 2; attempt++) {
            try {
                fs.linkSync(tmpPath, lockPath)
                return { ok: true, owns: true }
            } catch (err) {
                if (err?.code !== 'EEXIST') throw err
                const holder = readLockFile(lockPath)
                if (holder && isPidAliveFn(holder.pid)) {
                    const sameUser = String(holder.username || '').toLowerCase() === String(username || '').toLowerCase()
                    if (holder.pid === pid) {
                        if (sameUser && instanceId && holder.instanceId && holder.instanceId !== instanceId) {
                            return { ok: false, reason: 'session-locked', holder }
                        }
                        return { ok: true, owns: true }
                    }
                    if (sameUser) {
                        return { ok: false, reason: 'session-locked', holder }
                    }
                    return { ok: true, owns: false }
                }

                // Stale or corrupt lockfile: guard unlink with short-lived .reaping file
                if (!tryAcquireReapGuard(reapPath, nowMs)) {
                    return {
                        ok: false,
                        reason: 'session-locked',
                        holder: holder || { pid: '?', source: 'unknown', username: String(username || '') }
                    }
                }
                try {
                    const recheck = readLockFile(lockPath)
                    if (!recheck || !isPidAliveFn(recheck.pid)) {
                        safeUnlink(lockPath)
                    }
                } finally {
                    safeUnlink(reapPath)
                }
            }
        }
    } finally {
        safeUnlink(tmpPath)
    }

    const holder = readLockFile(lockPath)
    if (holder && isPidAliveFn(holder.pid) && holder.pid !== pid &&
        String(holder.username || '').toLowerCase() !== String(username || '').toLowerCase()) {
        return { ok: true, owns: false }
    }
    return {
        ok: false,
        reason: 'session-locked',
        holder: holder || { pid: '?', source: 'unknown', username: String(username || '') }
    }
}

export function releaseSessionLock(lockPath, { pid = process.pid, instanceId = '' } = {}) {
    if (!lockPath) return
    const holder = readLockFile(lockPath)
    if (!holder || holder.pid !== pid) return
    if (holder.instanceId && instanceId && holder.instanceId !== instanceId) return
    if (holder.instanceId && !instanceId) return
    safeUnlink(lockPath)
}
