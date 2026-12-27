import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { readJsonSafe, writeJsonAtomic } from '../fsUtil.js'
import { DATA_DIR } from '../storage.js'
import { DEFAULT_AUTO_SYNC_CRON, VALID_AUTO_SYNC_KINDS } from '../utils/cron.js'

const VALID_AUTO_SYNC_SET = new Set(VALID_AUTO_SYNC_KINDS)
const WEB_USER_RE = /^[A-Za-z0-9_.-]{3,24}$/
const MC_USER_RE = /^\.?[A-Za-z0-9_]{3,16}$/
const VALID_STATUSES = new Set(['pending', 'active', 'rejected', 'suspended'])
const VALID_AUTH_MODES = new Set(['offline', 'microsoft'])

function normalizeAuthMode(val) {
    return val === 'microsoft' ? 'microsoft' : 'offline'
}
const MIN_PASSWORD_LEN = 8
const MAX_PASSWORD_LEN = 128
const DEFAULT_SETTINGS = {
    registrationEnabled: true,
    maxConcurrentBots: 3,
    guestAutoConnect: false,
    autoSync: {
        enabled: false,
        cron: DEFAULT_AUTO_SYNC_CRON,
        kinds: [...VALID_AUTO_SYNC_KINDS]
    }
}

function normalizeAutoSync(raw, fallback = DEFAULT_SETTINGS.autoSync) {
    const src = raw && typeof raw === 'object' ? raw : {}
    const fb = fallback && typeof fallback === 'object' ? fallback : DEFAULT_SETTINGS.autoSync
    const enabled = typeof src.enabled === 'boolean' ? src.enabled : fb.enabled
    const cron = typeof src.cron === 'string' && src.cron.trim()
        ? src.cron.trim().replace(/\s+/g, ' ')
        : fb.cron
    let kinds = fb.kinds
    if (Array.isArray(src.kinds)) {
        const seen = new Set()
        kinds = []
        for (const item of src.kinds) {
            const k = String(item || '').trim().toLowerCase()
            if (VALID_AUTO_SYNC_SET.has(k) && !seen.has(k)) {
                seen.add(k)
                kinds.push(k)
            }
        }
    }
    return { enabled, cron, kinds: [...kinds] }
}

const DUMMY_PASSWORD_HASH = hashPassword(crypto.randomBytes(24).toString('hex'))

export function hashPassword(password) {
    const pw = String(password ?? '')
    const salt = crypto.randomBytes(16).toString('hex')
    const hash = crypto.scryptSync(pw, salt, 64).toString('hex')
    return `scrypt:${salt}:${hash}`
}

export function verifyPassword(password, storedHash) {
    if (typeof storedHash !== 'string') return false
    const parts = storedHash.split(':')
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false
    const [, salt, hashHex] = parts
    if (!salt || !/^[0-9a-f]{128}$/i.test(hashHex)) return false
    try {
        const expected = Buffer.from(hashHex, 'hex')
        const derived = crypto.scryptSync(String(password ?? ''), salt, expected.length)
        if (derived.length !== expected.length) return false
        return crypto.timingSafeEqual(derived, expected)
    } catch (_) {
        return false
    }
}

export function hashSessionToken(token) {
    return crypto.createHash('sha256').update(String(token ?? ''), 'utf8').digest('hex')
}

export function validateWebUsername(raw) {
    const value = String(raw ?? '').trim()
    if (!WEB_USER_RE.test(value)) {
        return {
            ok: false,
            reason: 'invalid-web-username',
            message: 'Web username must be 3-24 characters (letters, numbers, _, ., -).'
        }
    }
    return { ok: true, value }
}

export function validateMcUsername(raw, { reserved = [] } = {}) {
    const value = String(raw ?? '').trim()
    if (!MC_USER_RE.test(value)) {
        return {
            ok: false,
            reason: 'invalid-mc-username',
            message: 'Minecraft username must be 3-16 characters (letters, numbers, _; optional leading dot for Bedrock).'
        }
    }
    const lower = value.toLowerCase()
    const bare = lower.startsWith('.') ? lower.slice(1) : lower
    const reservedSet = new Set((reserved || []).map((r) => String(r || '').trim().toLowerCase()).filter(Boolean))
    if (reservedSet.has(lower) || reservedSet.has(bare)) {
        return {
            ok: false,
            reason: 'reserved-mc-username',
            message: 'That Minecraft username is reserved for the shared Guest bot.'
        }
    }
    return { ok: true, value }
}

export function validatePassword(raw) {
    const value = String(raw ?? '')
    if (value.length < MIN_PASSWORD_LEN || value.length > MAX_PASSWORD_LEN) {
        return {
            ok: false,
            reason: 'invalid-password',
            message: `Password must be between ${MIN_PASSWORD_LEN} and ${MAX_PASSWORD_LEN} characters.`
        }
    }
    return { ok: true, value }
}

function toPublicUser(user) {
    if (!user) return null
    const { passwordHash: _ignored, ...rest } = user
    return {
        ...rest,
        mcAuthMode: normalizeAuthMode(rest.mcAuthMode),
        mcVerified: Boolean(rest.mcVerified),
        mcVerifiedAt: typeof rest.mcVerifiedAt === 'string' && rest.mcVerifiedAt ? rest.mcVerifiedAt : null
    }
}

function clampBots(val, fallback) {
    const num = Number(val)
    if (!Number.isFinite(num)) return fallback
    return Math.max(1, Math.min(20, Math.round(num)))
}

export function createAuthStore({
    dataDir = DATA_DIR,
    guestUsername = 'mc-esgui',
    sessionTtlHours = 168,
    nowFn = () => new Date()
} = {}) {
    const usersFile = path.join(dataDir, 'users.json')
    const sessionsFile = path.join(dataDir, 'sessions.json')
    const settingsFile = path.join(dataDir, 'app_settings.json')
    const usersRoot = path.join(dataDir, 'users')
    const reservedMc = ['mc-esgui', guestUsername]

    function nowIso() {
        const d = nowFn()
        return (d instanceof Date ? d : new Date(d)).toISOString()
    }

    function nowMs() {
        const d = nowFn()
        return (d instanceof Date ? d : new Date(d)).getTime()
    }

    function loadUsers() {
        const data = readJsonSafe(usersFile, { users: [] })
        return Array.isArray(data.users) ? data.users : []
    }

    function saveUsers(users) {
        writeJsonAtomic(usersFile, { users })
    }

    function loadSessions() {
        const data = readJsonSafe(sessionsFile, { sessions: [] })
        return Array.isArray(data.sessions) ? data.sessions : []
    }

    function saveSessions(sessions) {
        writeJsonAtomic(sessionsFile, { sessions })
    }

    function pruneSessions(sessions) {
        const now = nowMs()
        return sessions.filter((s) => s && typeof s.tokenHash === 'string' && Date.parse(s.expiresAt) > now)
    }

    function getSettings() {
        const raw = readJsonSafe(settingsFile, DEFAULT_SETTINGS)
        return {
            registrationEnabled: typeof raw.registrationEnabled === 'boolean'
                ? raw.registrationEnabled
                : DEFAULT_SETTINGS.registrationEnabled,
            maxConcurrentBots: clampBots(raw.maxConcurrentBots, DEFAULT_SETTINGS.maxConcurrentBots),
            guestAutoConnect: typeof raw.guestAutoConnect === 'boolean'
                ? raw.guestAutoConnect
                : DEFAULT_SETTINGS.guestAutoConnect,
            autoSync: normalizeAutoSync(raw.autoSync, DEFAULT_SETTINGS.autoSync)
        }
    }

    function updateSettings(patch = {}) {
        const cur = getSettings()
        const next = {
            registrationEnabled: typeof patch.registrationEnabled === 'boolean'
                ? patch.registrationEnabled
                : cur.registrationEnabled,
            maxConcurrentBots: patch.maxConcurrentBots !== undefined
                ? clampBots(patch.maxConcurrentBots, cur.maxConcurrentBots)
                : cur.maxConcurrentBots,
            guestAutoConnect: typeof patch.guestAutoConnect === 'boolean'
                ? patch.guestAutoConnect
                : cur.guestAutoConnect,
            autoSync: patch.autoSync && typeof patch.autoSync === 'object'
                ? normalizeAutoSync(patch.autoSync, cur.autoSync)
                : cur.autoSync
        }
        writeJsonAtomic(settingsFile, next)
        return next
    }

    function userDataDir(userId) {
        const safe = String(userId || '').replace(/[^a-zA-Z0-9_-]/g, '')
        if (!safe) throw new Error('Invalid userId')
        return path.join(usersRoot, safe)
    }

    function hasAdmin() {
        return loadUsers().some((u) => u.role === 'admin' && u.status === 'active')
    }

    function countActiveAdmins(users) {
        return users.filter((u) => u.role === 'admin' && u.status === 'active').length
    }

    function isMcClaimed(users, mcUsername, excludeUserId = null) {
        const target = String(mcUsername || '').toLowerCase()
        if (!target) return false
        return users.some((u) =>
            u.id !== excludeUserId &&
            (u.status === 'active' || u.status === 'pending') &&
            String(u.mcUsername || '').toLowerCase() === target
        )
    }

    function bootstrapAdmin({ webUsername, password, mcUsername = '' } = {}) {
        const users = loadUsers()
        if (users.some((u) => u.role === 'admin' && u.status === 'active')) {
            return { created: false, reason: 'admin-exists' }
        }
        if (!String(password ?? '').trim()) {
            return { created: false, reason: 'missing-password' }
        }
        const wu = validateWebUsername(webUsername)
        if (!wu.ok) return { created: false, reason: wu.reason, message: wu.message }
        const pw = validatePassword(password)
        if (!pw.ok) return { created: false, reason: pw.reason, message: pw.message }

        let safeMc = ''
        if (String(mcUsername || '').trim()) {
            const mc = validateMcUsername(mcUsername, { reserved: reservedMc })
            if (mc.ok) safeMc = mc.value
        }

        const existing = users.find((u) => u.webUsername.toLowerCase() === wu.value.toLowerCase())
        const ts = nowIso()
        if (existing) {
            existing.role = 'admin'
            existing.status = 'active'
            existing.passwordHash = hashPassword(pw.value)
            if (safeMc) existing.mcUsername = safeMc
            existing.updatedAt = ts
            existing.approvedAt = existing.approvedAt || ts
            saveUsers(users)
            return { created: true, user: toPublicUser(existing) }
        }

        const user = {
            id: `u_${crypto.randomBytes(8).toString('hex')}`,
            webUsername: wu.value,
            passwordHash: hashPassword(pw.value),
            role: 'admin',
            status: 'active',
            mcUsername: safeMc,
            mcAuthMode: 'offline',
            mcVerified: false,
            mcVerifiedAt: null,
            createdAt: ts,
            updatedAt: ts,
            approvedAt: ts
        }
        users.push(user)
        saveUsers(users)
        return { created: true, user: toPublicUser(user) }
    }

    function registerUser({ webUsername, password, mcUsername } = {}) {
        const settings = getSettings()
        if (!settings.registrationEnabled) {
            return { ok: false, reason: 'registration-disabled', message: 'Registration is currently closed.' }
        }
        const wu = validateWebUsername(webUsername)
        if (!wu.ok) return wu
        const pw = validatePassword(password)
        if (!pw.ok) return pw
        const mc = validateMcUsername(mcUsername, { reserved: reservedMc })
        if (!mc.ok) return mc

        const users = loadUsers()
        if (users.some((u) => u.webUsername.toLowerCase() === wu.value.toLowerCase())) {
            return { ok: false, reason: 'web-username-taken', message: 'Web username is already taken.' }
        }
        if (isMcClaimed(users, mc.value)) {
            return { ok: false, reason: 'mc-username-taken', message: 'That Minecraft username is already claimed.' }
        }

        const ts = nowIso()
        const user = {
            id: `u_${crypto.randomBytes(8).toString('hex')}`,
            webUsername: wu.value,
            passwordHash: hashPassword(pw.value),
            role: 'user',
            status: 'pending',
            mcUsername: mc.value,
            mcAuthMode: 'offline',
            mcVerified: false,
            mcVerifiedAt: null,
            createdAt: ts,
            updatedAt: ts,
            approvedAt: null
        }
        users.push(user)
        saveUsers(users)
        return { ok: true, user: toPublicUser(user) }
    }

    function authenticateUser({ webUsername, password } = {}) {
        const name = String(webUsername ?? '').trim().toLowerCase()
        if (!name || typeof password !== 'string') {
            return { ok: false, reason: 'invalid-credentials', message: 'Invalid username or password.' }
        }
        const users = loadUsers()
        const user = users.find((u) => u.webUsername.toLowerCase() === name)
        const passwordOk = verifyPassword(password, user ? user.passwordHash : DUMMY_PASSWORD_HASH)
        if (!user || !passwordOk) {
            return { ok: false, reason: 'invalid-credentials', message: 'Invalid username or password.' }
        }
        return { ok: true, user: toPublicUser(user) }
    }

    function createSession(userId) {
        const token = crypto.randomBytes(32).toString('hex')
        const tokenHash = hashSessionToken(token)
        const ts = nowIso()
        const ttlMs = Math.max(1, Number(sessionTtlHours) || 168) * 60 * 60 * 1000
        const expiresAt = new Date(nowMs() + ttlMs).toISOString()
        const sessions = pruneSessions(loadSessions())
        sessions.push({ tokenHash, userId, createdAt: ts, expiresAt })
        saveSessions(sessions)
        return { token, expiresAt }
    }

    function getSessionUser(token) {
        if (!token || typeof token !== 'string') return null
        const tokenHash = hashSessionToken(token)
        const sessions = loadSessions()
        const now = nowMs()
        const match = sessions.find((s) => s.tokenHash === tokenHash && Date.parse(s.expiresAt) > now)
        if (!match) return null
        const user = loadUsers().find((u) => u.id === match.userId)
        return user ? toPublicUser(user) : null
    }

    function revokeSession(token) {
        if (!token) return
        const tokenHash = hashSessionToken(token)
        const next = pruneSessions(loadSessions()).filter((s) => s.tokenHash !== tokenHash)
        saveSessions(next)
    }

    function revokeUserSessions(userId, exceptTokenHash = null) {
        const next = pruneSessions(loadSessions()).filter((s) => {
            if (s.userId !== userId) return true
            return Boolean(exceptTokenHash && s.tokenHash === exceptTokenHash)
        })
        saveSessions(next)
    }

    function changePassword(userId, { currentPassword, newPassword } = {}, keepToken = null) {
        const pw = validatePassword(newPassword)
        if (!pw.ok) return pw
        const users = loadUsers()
        const user = users.find((u) => u.id === userId)
        if (!user) return { ok: false, reason: 'not-found', message: 'User not found.' }
        if (user.status === 'suspended' || user.status === 'rejected') {
            return { ok: false, reason: 'account-disabled', message: 'Account is suspended or rejected.' }
        }
        if (!verifyPassword(currentPassword, user.passwordHash)) {
            return { ok: false, reason: 'wrong-password', message: 'Current password is incorrect.' }
        }
        user.passwordHash = hashPassword(pw.value)
        user.updatedAt = nowIso()
        saveUsers(users)
        const keepHash = keepToken ? hashSessionToken(keepToken) : null
        revokeUserSessions(userId, keepHash)
        return { ok: true, user: toPublicUser(user) }
    }

    function updateMcUsername(userId, { mcUsername, currentPassword } = {}) {
        const mc = validateMcUsername(mcUsername, { reserved: reservedMc })
        if (!mc.ok) return mc
        const users = loadUsers()
        const user = users.find((u) => u.id === userId)
        if (!user) return { ok: false, reason: 'not-found', message: 'User not found.' }
        if (user.status === 'suspended' || user.status === 'rejected') {
            return { ok: false, reason: 'account-disabled', message: 'Account is suspended or rejected.' }
        }
        if (!verifyPassword(currentPassword, user.passwordHash)) {
            return { ok: false, reason: 'wrong-password', message: 'Current password is incorrect.' }
        }
        if (isMcClaimed(users, mc.value, userId)) {
            return { ok: false, reason: 'mc-username-taken', message: 'That Minecraft username is already claimed.' }
        }
        const changed = String(user.mcUsername || '').toLowerCase() !== mc.value.toLowerCase()
        user.mcUsername = mc.value
        if (changed) {
            user.mcVerified = false
            user.mcVerifiedAt = null
        }
        if (user.role !== 'admin') {
            user.status = 'pending'
            user.approvedAt = null
        }
        user.updatedAt = nowIso()
        saveUsers(users)
        return { ok: true, user: toPublicUser(user) }
    }

    function markMcVerified(userId, verifiedAtIso = null) {
        const users = loadUsers()
        const user = users.find((u) => u.id === userId)
        if (!user) return { ok: false, reason: 'not-found', message: 'User not found.' }
        if (user.status === 'suspended' || user.status === 'rejected') {
            return { ok: false, reason: 'account-disabled', message: 'Account is suspended or rejected.' }
        }
        user.mcVerified = true
        user.mcVerifiedAt = typeof verifiedAtIso === 'string' && verifiedAtIso.trim()
            ? verifiedAtIso.trim()
            : nowIso()
        user.updatedAt = nowIso()
        saveUsers(users)
        return { ok: true, user: toPublicUser(user) }
    }

    function verifyUserPassword(userId, currentPassword) {
        const user = loadUsers().find((u) => u.id === userId)
        if (!user) return { ok: false, reason: 'not-found', message: 'User not found.' }
        if (!verifyPassword(currentPassword, user.passwordHash)) {
            return { ok: false, reason: 'wrong-password', message: 'Current password is incorrect.' }
        }
        return { ok: true, user: toPublicUser(user) }
    }

    function msaCacheDirForUser(userId) {
        return path.join(userDataDir(userId), 'msa-cache')
    }

    function clearUserMsaCache(userId) {
        try {
            fs.rmSync(msaCacheDirForUser(userId), { recursive: true, force: true })
        } catch (_) {}
    }

    function updateMcAuthMode(userId, { mcAuthMode, currentPassword } = {}) {
        const mode = String(mcAuthMode || '').trim().toLowerCase()
        if (!VALID_AUTH_MODES.has(mode)) {
            return { ok: false, reason: 'invalid-auth-mode', message: 'Invalid Minecraft auth mode.' }
        }
        const users = loadUsers()
        const user = users.find((u) => u.id === userId)
        if (!user) return { ok: false, reason: 'not-found', message: 'User not found.' }
        if (user.status === 'suspended' || user.status === 'rejected') {
            return { ok: false, reason: 'account-disabled', message: 'Account is suspended or rejected.' }
        }
        if (!verifyPassword(currentPassword, user.passwordHash)) {
            return { ok: false, reason: 'wrong-password', message: 'Current password is incorrect.' }
        }
        user.mcAuthMode = mode
        user.updatedAt = nowIso()
        saveUsers(users)
        clearUserMsaCache(userId)
        return { ok: true, user: toPublicUser(user) }
    }

    function setUserStatus(userId, status) {
        if (!VALID_STATUSES.has(status)) {
            return { ok: false, reason: 'invalid-status', message: 'Invalid status.' }
        }
        const users = loadUsers()
        const user = users.find((u) => u.id === userId)
        if (!user) return { ok: false, reason: 'not-found', message: 'User not found.' }
        if (user.role === 'admin' && user.status === 'active' && status !== 'active' && countActiveAdmins(users) <= 1) {
            return { ok: false, reason: 'cannot-remove-last-admin', message: 'Cannot suspend or deactivate the last active admin.' }
        }
        if (status === 'active' && isMcClaimed(users, user.mcUsername, userId)) {
            return { ok: false, reason: 'mc-username-taken', message: 'Another active or pending account already claims that Minecraft username.' }
        }
        const ts = nowIso()
        user.status = status
        user.updatedAt = ts
        if (status === 'active') user.approvedAt = user.approvedAt || ts
        saveUsers(users)
        return { ok: true, user: toPublicUser(user) }
    }

    function resetUserPassword(userId, newPassword) {
        const pw = validatePassword(newPassword)
        if (!pw.ok) return pw
        const users = loadUsers()
        const user = users.find((u) => u.id === userId)
        if (!user) return { ok: false, reason: 'not-found', message: 'User not found.' }
        user.passwordHash = hashPassword(pw.value)
        user.updatedAt = nowIso()
        saveUsers(users)
        revokeUserSessions(userId)
        return { ok: true, user: toPublicUser(user) }
    }

    function deleteUser(userId, { currentPassword, skipPasswordCheck = false } = {}) {
        const users = loadUsers()
        const idx = users.findIndex((u) => u.id === userId)
        if (idx < 0) return { ok: false, reason: 'not-found', message: 'User not found.' }
        const user = users[idx]
        if (!skipPasswordCheck && !verifyPassword(currentPassword, user.passwordHash)) {
            return { ok: false, reason: 'wrong-password', message: 'Current password is incorrect.' }
        }
        if (user.role === 'admin' && user.status === 'active' && countActiveAdmins(users) <= 1) {
            return { ok: false, reason: 'cannot-remove-last-admin', message: 'Cannot delete the last active admin.' }
        }
        users.splice(idx, 1)
        saveUsers(users)
        revokeUserSessions(userId)
        try {
            fs.rmSync(userDataDir(userId), { recursive: true, force: true })
        } catch (_) {}
        return { ok: true, user: toPublicUser(user) }
    }

    function getUserById(userId) {
        const user = loadUsers().find((u) => u.id === userId)
        return user ? toPublicUser(user) : null
    }

    function listUsers() {
        return loadUsers().map(toPublicUser)
    }

    return {
        dataDir,
        usersFile,
        sessionsFile,
        settingsFile,
        userDataDir,
        msaCacheDirForUser,
        clearUserMsaCache,
        hasAdmin,
        getSettings,
        updateSettings,
        bootstrapAdmin,
        registerUser,
        authenticateUser,
        createSession,
        getSessionUser,
        revokeSession,
        revokeUserSessions,
        changePassword,
        updateMcUsername,
        markMcVerified,
        updateMcAuthMode,
        verifyUserPassword,
        setUserStatus,
        resetUserPassword,
        deleteUser,
        getUserById,
        listUsers
    }
}
