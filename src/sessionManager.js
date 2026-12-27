import fs from 'node:fs'
import path from 'node:path'
import { createMcClient } from './mc/connection.js'
import { sessionLockPathForUser } from './mc/sessionLock.js'
import { parseJobsQuestsWindow } from './services/jobs.js'
import { readJsonSafe, writeJsonAtomic } from './fsUtil.js'
import { DATA_DIR, savePlayerState } from './storage.js'

const MAX_CHAT = 200
const MAX_SYNC_LOG = 100
const EMPTY_RIWAYAT = {
    captured_at: null,
    items: [],
    summary: { totalBuy: 0, totalSell: 0, netCashflow: 0, countBuy: 0, countSell: 0, byDay: [], topExpenses: [], topIncome: [] },
    unparsedCount: 0
}
const EMPTY_JOBS_STATS = { captured_at: null, stats: {}, limit: null }
const EMPTY_JOBS_QUESTS = { chat: [], windows: [] }
const LEGACY_PERSONAL_FILES = [
    'player_state.json',
    'jobs_stats_dump.json',
    'jobs_quests_dump.json',
    'riwayat_dump.json'
]

function writeSseSafe(clients, event, data) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    for (const res of Array.from(clients)) {
        if (!res || res.destroyed || res.writableEnded) {
            clients.delete(res)
            continue
        }
        try {
            res.write(payload)
        } catch (_) {
            clients.delete(res)
        }
    }
}

function copyLegacyPersonalFilesOnce(rootDir, userDir) {
    try {
        fs.mkdirSync(userDir, { recursive: true })
        for (const name of LEGACY_PERSONAL_FILES) {
            const src = path.join(rootDir, name)
            const dst = path.join(userDir, name)
            if (fs.existsSync(src) && !fs.existsSync(dst)) {
                fs.copyFileSync(src, dst)
            }
        }
    } catch (_) {
        // Best-effort one-time copy
    }
}

function loadUserDatasets(userDir) {
    const playerRaw = readJsonSafe(path.join(userDir, 'player_state.json'), { balance: null, updated_at: null })
    const balance = typeof playerRaw.balance === 'number' && Number.isFinite(playerRaw.balance) ? playerRaw.balance : null
    const balanceUpdatedAt = typeof playerRaw.updated_at === 'string' ? playerRaw.updated_at : null
    const jobsStats = readJsonSafe(path.join(userDir, 'jobs_stats_dump.json'), EMPTY_JOBS_STATS)
    const jobsQuests = readJsonSafe(path.join(userDir, 'jobs_quests_dump.json'), EMPTY_JOBS_QUESTS)
    const riwayat = readJsonSafe(path.join(userDir, 'riwayat_dump.json'), EMPTY_RIWAYAT)
    const quests = parseJobsQuestsWindow(jobsQuests?.windows?.[0])
    return { balance, balanceUpdatedAt, jobsStats, jobsQuests, quests, riwayat }
}

function timestampLine(line) {
    const ts = new Date().toLocaleTimeString('en-GB', { hour12: false })
    return `${ts} ${line}`
}

function isBotCountingState(st) {
    return st === 'connecting' || st === 'online'
}

export function createSessionManager({
    config,
    authStore,
    dataDir = DATA_DIR,
    clientFactory = createMcClient,
    savePlayerStateFn = savePlayerState,
    onGuestChange = () => {},
    onUserStateChange = () => {}
} = {}) {
    if (!config) throw new Error('createSessionManager requires config')
    if (!authStore) throw new Error('createSessionManager requires authStore')

    const guestUsername = config.guest?.username || 'mc-esgui'
    const guestSpawnPos = config.guest?.spawnPos || null
    const guestReturnCmd = config.guest?.returnCmd || '/spawn'

    let guestState = {
        status: 'offline',
        username: guestUsername,
        host: config.host,
        port: config.port,
        message: 'Offline',
        cooldownUntil: null,
        busy: false
    }
    let guestOnlinePlayers = null
    let guestOnlinePlayerList = []
    let guestSyncRunning = false
    let guestSyncKind = null
    let guestSyncLogs = []
    let guestChatLog = []

    const userSessions = new Map()

    function appendGuestLog(line) {
        const stamped = timestampLine(line)
        guestSyncLogs = [...guestSyncLogs.slice(-(MAX_SYNC_LOG - 1)), stamped]
        onGuestChange({ type: 'sync_log', line: stamped })
    }

    const allowMicrosoftAuth = Boolean(config.allowMicrosoftAuth)
    const guestAuthMode = allowMicrosoftAuth && config.auth === 'microsoft' ? 'microsoft' : 'offline'
    const guestClientOpts = {
        ...config,
        username: guestUsername,
        auth: guestAuthMode
    }
    if (guestAuthMode === 'microsoft') {
        guestClientOpts.profilesFolder = path.join(dataDir, 'guest', 'msa-cache')
    }

    const guestClient = clientFactory(guestClientOpts, {
        onState: (next) => {
            guestState = next
            if (next.status !== 'online') {
                guestOnlinePlayerList = []
            }
            onGuestChange({ type: 'state' })
        },
        onChat: (entry) => {
            guestChatLog = [...guestChatLog.slice(-(MAX_CHAT - 1)), entry]
        },
        onBalance: () => {},
        onOnlinePlayers: (count) => {
            guestOnlinePlayers = count
            onGuestChange({ type: 'state' })
        },
        onOnlinePlayerList: (list) => {
            guestOnlinePlayerList = Array.isArray(list) ? list : []
            onGuestChange({ type: 'state' })
        },
        onUnexpectedWindow: () => {}
    }, {
        sessionSource: 'web:guest',
        lockPath: sessionLockPathForUser(guestUsername, dataDir)
    })

    function getGuestState() {
        return { ...guestClient.getState?.() || guestState }
    }

    function getGuestOnlinePlayers() {
        return guestOnlinePlayers
    }

    function getGuestOnlinePlayerList() {
        return guestOnlinePlayerList.slice()
    }

    function getGuestSyncInfo() {
        return { running: guestSyncRunning, kind: guestSyncKind }
    }

    function setGuestSyncInfo(running, kind = null) {
        guestSyncRunning = Boolean(running)
        guestSyncKind = kind
        guestClient.setBusy?.(guestSyncRunning)
        onGuestChange({ type: 'state' })
    }

    function getGuestSyncLogs() {
        return guestSyncLogs.slice()
    }

    function getGuestChatLog() {
        return guestChatLog.slice()
    }

    function sendGuestChat(rawMessage) {
        return guestClient.sendChat(rawMessage)
    }

    function getGuestBot() {
        return guestClient.getBot?.() || null
    }

    function getGuestTps() {
        return guestClient.getTps?.() ?? null
    }

    function getGuestInventory() {
        return guestClient.getInventory?.() ?? []
    }

    function getGuestPosition() {
        const bot = getGuestBot()
        const pos = bot?.entity?.position
        if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) {
            return null
        }
        const x = Number(pos.x.toFixed(2))
        const y = Number(pos.y.toFixed(2))
        const z = Number(pos.z.toFixed(2))
        let distance = null
        if (guestSpawnPos && Number.isFinite(guestSpawnPos.x) && Number.isFinite(guestSpawnPos.y) && Number.isFinite(guestSpawnPos.z)) {
            const dx = x - guestSpawnPos.x
            const dy = y - guestSpawnPos.y
            const dz = z - guestSpawnPos.z
            distance = Number(Math.sqrt(dx * dx + dy * dy + dz * dz).toFixed(2))
        }
        return { x, y, z, target: guestSpawnPos, distance }
    }

    function countActiveBots() {
        let count = 0
        if (isBotCountingState(getGuestState().status)) count++
        for (const sess of userSessions.values()) {
            if (isBotCountingState(sess.client.getState?.().status || sess.mcState.status)) count++
        }
        return count
    }

    function checkBotLimit(currentStatus) {
        if (isBotCountingState(currentStatus)) return { ok: true }
        const max = authStore.getSettings().maxConcurrentBots
        const active = countActiveBots()
        if (active >= max) {
            return {
                ok: false,
                reason: 'bot-limit-reached',
                message: `Concurrent bot limit reached (${active}/${max}).`
            }
        }
        return { ok: true }
    }

    async function connectGuest() {
        const check = checkBotLimit(getGuestState().status)
        if (!check.ok) return check
        return guestClient.connect()
    }

    function disconnectGuest() {
        guestClient.disconnect()
    }

    function sendGuestReturn() {
        return guestClient.sendChat(guestReturnCmd)
    }

    function resolveUserAuthMode(userOrSession) {
        return allowMicrosoftAuth && userOrSession?.mcAuthMode === 'microsoft' ? 'microsoft' : 'offline'
    }

    function makeUserClient(session) {
        const authMode = resolveUserAuthMode(session)
        const clientCfg = {
            ...config,
            username: session.mcUsername,
            auth: authMode
        }
        if (authMode === 'microsoft') {
            clientCfg.profilesFolder = authStore.msaCacheDirForUser(session.userId)
        }
        return clientFactory(clientCfg, {
            onState: (next) => {
                session.mcState = next
                if (next.status !== 'online') {
                    session.onlinePlayerList = []
                }
                onUserStateChange(session)
            },
            onChat: (entry) => {
                session.chatLog = [...session.chatLog.slice(-(MAX_CHAT - 1)), entry]
                writeSseSafe(session.sseClients, 'chat', entry)
            },
            onBalance: (val) => {
                if (session.removed || !authStore.getUserById(session.userId)) return
                if (typeof val !== 'number' || !Number.isFinite(val)) return
                session.balance = val
                session.balanceUpdatedAt = new Date().toISOString()
                try {
                    savePlayerStateFn(val, path.join(session.dataDir, 'player_state.json'))
                } catch (_) {}
                onUserStateChange(session)
            },
            onOnlinePlayers: (count) => {
                session.onlinePlayers = count
                onUserStateChange(session)
            },
            onOnlinePlayerList: (list) => {
                session.onlinePlayerList = Array.isArray(list) ? list : []
                onUserStateChange(session)
            },
            onUnexpectedWindow: ({ title, size }) => {
                const entry = {
                    text: `[GUI closed] "${title || 'Window'}" (${size} slots) - interactive chest GUIs are disabled.`,
                    kind: 'system',
                    time: Date.now()
                }
                session.chatLog = [...session.chatLog.slice(-(MAX_CHAT - 1)), entry]
                writeSseSafe(session.sseClients, 'chat', entry)
            }
        }, {
            sessionSource: `web:${session.userId}`,
            lockPath: sessionLockPathForUser(session.mcUsername, dataDir)
        })
    }

    function getUserSession(user) {
        if (!user || !user.id) return null
        const existing = userSessions.get(user.id)
        if (existing) {
            existing.role = user.role
            existing.status = user.status
            const nextAuthMode = resolveUserAuthMode(user)
            if ((user.mcUsername && existing.mcUsername !== user.mcUsername) || existing.mcAuthMode !== nextAuthMode) {
                try { existing.client.disconnect() } catch (_) {}
                if (user.mcUsername) existing.mcUsername = user.mcUsername
                existing.mcAuthMode = nextAuthMode
                existing.mcState = {
                    ...existing.mcState,
                    username: existing.mcUsername,
                    status: 'offline',
                    msaCode: null,
                    authMismatch: false,
                    message: 'Offline'
                }
                existing.client = makeUserClient(existing)
            }
            return existing
        }

        const userDir = authStore.userDataDir(user.id)
        if (user.role === 'admin') {
            copyLegacyPersonalFilesOnce(dataDir, userDir)
        } else {
            fs.mkdirSync(userDir, { recursive: true })
        }
        const loaded = loadUserDatasets(userDir)
        const session = {
            userId: user.id,
            role: user.role,
            status: user.status,
            mcUsername: user.mcUsername || '',
            mcAuthMode: resolveUserAuthMode(user),
            dataDir: userDir,
            mcState: {
                status: 'offline',
                username: user.mcUsername || '',
                host: config.host,
                port: config.port,
                message: 'Offline',
                cooldownUntil: null,
                busy: false
            },
            balance: loaded.balance,
            balanceUpdatedAt: loaded.balanceUpdatedAt,
            onlinePlayers: null,
            onlinePlayerList: [],
            jobsStats: loaded.jobsStats,
            jobsQuests: loaded.jobsQuests,
            quests: loaded.quests,
            riwayat: loaded.riwayat,
            chatLog: [],
            syncLogs: [],
            driftWarnings: [],
            syncRunning: false,
            syncKind: null,
            removed: false,
            sseClients: new Set(),
            sseTokens: new Map(),
            client: null
        }

        session.appendSyncLog = (line) => {
            const stamped = timestampLine(line)
            session.syncLogs = [...session.syncLogs.slice(-(MAX_SYNC_LOG - 1)), stamped]
            writeSseSafe(session.sseClients, 'sync_log', { line: stamped })
        }
        session.broadcast = (event, data) => {
            writeSseSafe(session.sseClients, event, data)
        }
        session.savePlayerState = (bal) => {
            writeJsonAtomic(path.join(session.dataDir, 'player_state.json'), {
                balance: bal,
                updated_at: new Date().toISOString()
            })
        }
        session.client = makeUserClient(session)
        userSessions.set(user.id, session)
        return session
    }

    async function connectUser(user) {
        const session = getUserSession(user)
        if (!session) return { ok: false, reason: 'invalid-user', message: 'Invalid user.' }
        if (!session.mcUsername) {
            return { ok: false, reason: 'missing-mc-username', message: 'Set a Minecraft username in Account first.' }
        }
        const curStatus = session.client.getState?.().status || session.mcState.status
        const check = checkBotLimit(curStatus)
        if (!check.ok) return check
        return session.client.connect()
    }

    function disconnectUser(userId) {
        const session = userSessions.get(userId)
        if (!session) return
        session.client.disconnect()
    }

    function closeSseResponse(session, res) {
        try { res.end() } catch (_) {}
        session.sseClients.delete(res)
        session.sseTokens.delete(res)
    }

    function closeSseByTokenHash(userId, tokenHash) {
        const session = userSessions.get(userId)
        if (!session || !tokenHash) return
        for (const res of Array.from(session.sseClients)) {
            if (session.sseTokens.get(res) === tokenHash) {
                closeSseResponse(session, res)
            }
        }
    }

    function closeSseExceptTokenHash(userId, keepTokenHash) {
        const session = userSessions.get(userId)
        if (!session) return
        for (const res of Array.from(session.sseClients)) {
            if (session.sseTokens.get(res) !== keepTokenHash) {
                closeSseResponse(session, res)
            }
        }
    }

    function removeUserSession(userId) {
        const session = userSessions.get(userId)
        if (!session) return
        session.removed = true
        try { session.client.disconnect() } catch (_) {}
        for (const res of Array.from(session.sseClients)) {
            closeSseResponse(session, res)
        }
        userSessions.delete(userId)
    }

    function getExistingUserSession(userId) {
        return userSessions.get(userId) || null
    }

    function broadcastAdmins(event, data) {
        for (const sess of userSessions.values()) {
            if (sess.removed || sess.role !== 'admin' || sess.status !== 'active') continue
            const fresh = authStore.getUserById?.(sess.userId)
            if (!fresh || fresh.role !== 'admin' || fresh.status !== 'active') continue
            writeSseSafe(sess.sseClients, event, data)
        }
    }

    function listActiveUsers() {
        const out = []
        for (const sess of userSessions.values()) {
            out.push({
                userId: sess.userId,
                mcUsername: sess.mcUsername,
                status: sess.client.getState?.().status || sess.mcState.status,
                syncRunning: sess.syncRunning,
                syncKind: sess.syncKind
            })
        }
        return out
    }

    function clearUserMsaCache(userId) {
        const sess = userSessions.get(userId)
        if (sess) {
            try { sess.client.disconnect() } catch (_) {}
            sess.mcState = {
                ...sess.mcState,
                status: 'offline',
                msaCode: null,
                authMismatch: false,
                message: 'Offline'
            }
        }
        authStore.clearUserMsaCache?.(userId)
    }

    function closeAll() {
        try { guestClient.disconnect() } catch (_) {}
        for (const userId of Array.from(userSessions.keys())) {
            removeUserSession(userId)
        }
    }

    return {
        guestUsername,
        guestSpawnPos,
        guestReturnCmd,
        appendGuestLog,
        getGuestState,
        getGuestOnlinePlayers,
        getGuestOnlinePlayerList,
        getGuestSyncInfo,
        setGuestSyncInfo,
        getGuestSyncLogs,
        getGuestChatLog,
        sendGuestChat,
        getGuestBot,
        getGuestTps,
        getGuestInventory,
        getGuestPosition,
        connectGuest,
        disconnectGuest,
        sendGuestReturn,
        getUserSession,
        getExistingUserSession,
        connectUser,
        disconnectUser,
        closeSseByTokenHash,
        closeSseExceptTokenHash,
        removeUserSession,
        clearUserMsaCache,
        countActiveBots,
        listActiveUsers,
        broadcastAdmins,
        closeAll
    }
}
