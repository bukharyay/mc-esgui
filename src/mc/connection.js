import crypto from 'node:crypto'
import net from 'node:net'
import mineflayer from 'mineflayer'
import { assertOnlineConfig } from '../config.js'
import { captureCommandTree } from '../services/discovery.js'
import { stripMcFormatting, extractCompoundText } from './text.js'
import { parseCompactNumber } from '../utils/number.js'
import {
    DEFAULT_SESSION_LOCK_PATH,
    sessionLockPathForUser,
    checkSessionLock,
    acquireSessionLock,
    releaseSessionLock
} from './sessionLock.js'

export { parseCompactNumber }

export function checkTcpPort(host, port, timeoutMs = 1500) {
    return new Promise((resolve) => {
        const socket = new net.Socket()
        let settled = false

        const done = (ok) => {
            if (settled) return
            settled = true
            socket.destroy()
            resolve(ok)
        }

        socket.setTimeout(timeoutMs)
        socket.once('connect', () => done(true))
        socket.once('timeout', () => done(false))
        socket.once('error', () => done(false))
        socket.connect(port, host)
    })
}

export function parseCooldownSeconds(reason) {
    if (reason == null) return null
    const text = stripMcFormatting(extractCompoundText(reason).join(' '))
    const m = text.match(/wait\s+(\d+)\s+seconds?/i)
    if (!m) return null
    const seconds = Number(m[1])
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null
}

function isPlayerChatLine(clean) {
    return /^<[^>]+>\s/.test(clean) || /^\[[^\]]+\]\s+[A-Za-z0-9_]+:\s/.test(clean)
}

export function parseBalanceFromText(text) {
    if (!text) return null
    const clean = stripMcFormatting(text)
    if (isPlayerChatLine(clean)) return null
    const m = clean.match(/(?:balance|saldo|money|uang(?:mu)?|cash)\s*:?\s*(?:rp\.?\s*|\$\s*)?([0-9][0-9,]*(?:\.[0-9]+)?(?:\s*[kmb](?![A-Za-z0-9_]))?)/i)
    if (!m) return null
    return parseCompactNumber(m[1])
}

export function parseBalanceFromScoreboard(bot) {
    const items = bot?.scoreboard?.sidebar?.items
    if (!Array.isArray(items) || items.length === 0) return null
    for (const item of items) {
        const text = stripMcFormatting(extractCompoundText(item?.displayName ?? item?.name).join(' '))
        const bal = parseBalanceFromText(text)
        if (bal != null) return bal
    }
    return null
}

export function parseOnlinePlayers(text) {
    if (!text) return null
    const clean = stripMcFormatting(text)
    if (isPlayerChatLine(clean)) return null
    const m = clean.match(/(?:pemain online|online players?)\s*:?\s*(\d+)/i)
    if (!m) return null
    const count = Number(m[1])
    return Number.isFinite(count) ? count : null
}

export function extractOnlinePlayerList(bot, max = 100) {
    const players = bot?.players
    if (!players || typeof players !== 'object') return []
    const out = []
    for (const [rawName, info] of Object.entries(players)) {
        const name = String(rawName || '').trim()
        if (!name) continue
        const rawPing = info?.ping != null && info?.ping !== '' ? Number(info.ping) : NaN
        const ping = Number.isFinite(rawPing) && rawPing >= 0 ? Math.round(rawPing) : null
        out.push({ name, ping })
    }
    out.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
    return out.slice(0, Math.max(1, max))
}

export function createTpsTracker(windowSize = 10) {
    const maxSamples = Math.max(1, Number(windowSize) || 10)
    let lastAge = null
    let lastTs = null
    const samples = []

    function record(rawAge, ts = Date.now()) {
        if (rawAge == null || !Number.isFinite(ts)) return
        let age
        try {
            age = typeof rawAge === 'bigint' ? rawAge : BigInt(Math.trunc(Number(rawAge)))
        } catch (_) {
            return
        }
        if (lastAge !== null && lastTs !== null) {
            const deltaMs = ts - lastTs
            const deltaTicks = Number(age - lastAge)
            if (deltaMs >= 250 && deltaTicks >= 0) {
                const rawTps = deltaTicks / (deltaMs / 1000)
                const clamped = Math.max(0, Math.min(20, rawTps))
                samples.push(clamped)
                if (samples.length > maxSamples) samples.shift()
            }
        }
        lastAge = age
        lastTs = ts
    }

    function getTps() {
        if (samples.length === 0) return null
        const avg = samples.reduce((sum, v) => sum + v, 0) / samples.length
        return Number(avg.toFixed(1))
    }

    function reset() {
        lastAge = null
        lastTs = null
        samples.length = 0
    }

    return { record, getTps, reset }
}

export function extractBotInventory(bot) {
    const items = bot?.inventory?.items?.()
    if (!Array.isArray(items) || items.length === 0) return []
    return items
        .filter((it) => it && it.name)
        .map((it) => {
            const enchants = Array.isArray(it.enchants)
                ? it.enchants
                    .map((e) => (e?.name ? `${e.name}${e.lvl != null ? ` ${e.lvl}` : ''}` : ''))
                    .filter(Boolean)
                : []
            return {
                slot: Number.isInteger(it.slot) ? it.slot : -1,
                id: String(it.name),
                displayName: String(it.displayName || it.name),
                count: Number.isFinite(it.count) && it.count > 0 ? it.count : 1,
                enchants
            }
        })
        .sort((a, b) => a.slot - b.slot)
}

function isNoiseChat(msg) {
    return /Generating audio session|Click here to open the Web Client|Proximity Voice Chat/i.test(msg)
}

function isAuthFailureReason(text) {
    return /NOT_ENTITLED|failed to verify username|unverified|invalid session|not authenticated with minecraft/i.test(String(text || ''))
}

export function createMcClient(config, callbacks = {}, deps = {}) {
    const {
        onState = () => {},
        onChat = () => {},
        onBalance = () => {},
        onOnlinePlayers = () => {},
        onOnlinePlayerList = () => {},
        onUnexpectedWindow = () => {},
        onMsaCode = () => {}
    } = callbacks

    const {
        checkPortFn = checkTcpPort,
        createBotFn = (opts) => mineflayer.createBot(opts),
        sessionSource = 'cli',
        lockPath: customLockPath
    } = deps
    const lockPath = customLockPath === undefined
        ? (config.username ? sessionLockPathForUser(config.username) : DEFAULT_SESSION_LOCK_PATH)
        : customLockPath
    const instanceId = crypto.randomUUID()

    let bot = null
    let lastInstance = null
    let detachCommandTree = () => {}
    let detachTps = () => {}
    const tpsTracker = createTpsTracker(10)
    let connectSeq = 0
    let balanceTimer = null
    let ownsLock = false
    let exitHandler = null
    let state = {
        status: 'offline',
        username: config.username || '',
        host: config.host,
        port: config.port,
        message: '',
        cooldownUntil: null,
        busy: false,
        msaCode: null,
        authMismatch: false
    }

    function updateState(patch) {
        state = { ...state, ...patch }
        onState({ ...state })
    }

    function clearBalanceTimer() {
        if (balanceTimer) {
            clearTimeout(balanceTimer)
            balanceTimer = null
        }
    }

    function releaseLock() {
        if (!ownsLock) return
        ownsLock = false
        if (exitHandler) {
            process.removeListener('exit', exitHandler)
            exitHandler = null
        }
        try {
            releaseSessionLock(lockPath, { instanceId })
        } catch (_) {}
    }

    function formatLockMessage(holder) {
        const src = holder?.source || 'another process'
        const pid = holder?.pid ?? '?'
        return `Account already connected via ${src} (PID ${pid}).`
    }

    function markLockOwned() {
        ownsLock = true
        if (!exitHandler) {
            exitHandler = () => {
                try {
                    releaseSessionLock(lockPath, { instanceId })
                } catch (_) {}
            }
            process.once('exit', exitHandler)
        }
    }

    function refreshBalance() {
        if (!bot || state.status !== 'online' || state.busy) return false
        const sbBal = parseBalanceFromScoreboard(bot)
        if (sbBal != null) onBalance(sbBal)
        const balCmd = config?.commands?.bal || '/bal'
        try {
            bot.chat(balCmd)
            return true
        } catch (_) {
            return false
        }
    }

    function setBusy(busy) {
        updateState({ busy: Boolean(busy) })
    }

    async function connect() {
        if (state.status === 'connecting' || state.status === 'online') {
            return { ok: false, reason: 'already-connected' }
        }

        if (state.cooldownUntil && Date.now() < state.cooldownUntil) {
            const left = Math.ceil((state.cooldownUntil - Date.now()) / 1000)
            updateState({
                status: 'cooldown',
                message: `Cooldown active: wait ${left}s before reconnecting.`
            })
            return { ok: false, reason: 'cooldown', secondsLeft: left }
        }

        try {
            assertOnlineConfig(config)
        } catch (err) {
            updateState({ status: 'error', message: err.message })
            return { ok: false, reason: 'config', error: err.message }
        }

        if (lockPath) {
            const preLock = checkSessionLock(lockPath, { username: config.username, instanceId })
            if (!preLock.ok) {
                const msg = formatLockMessage(preLock.holder)
                updateState({ status: 'offline', message: msg })
                return { ok: false, reason: 'session-locked', holder: preLock.holder, message: msg }
            }
        }

        const seq = ++connectSeq
        updateState({
            status: 'connecting',
            username: config.username,
            cooldownUntil: null,
            msaCode: null,
            authMismatch: false,
            message: config.proxyCheck
                ? `Checking proxy ${config.host}:${config.port}...`
                : `Connecting to ${config.host}:${config.port}...`
        })

        if (config.proxyCheck) {
            const reachable = await checkPortFn(config.host, config.port, 1500)
            if (seq !== connectSeq) {
                return { ok: false, reason: 'cancelled' }
            }
            if (!reachable) {
                updateState({
                    status: 'offline',
                    cooldownUntil: null,
                    message: `Proxy unreachable at ${config.host}:${config.port}`
                })
                return { ok: false, reason: 'unreachable' }
            }
            updateState({ message: `Connecting to ${config.host}:${config.port}...` })
        }

        if (lockPath) {
            let lockRes
            try {
                lockRes = acquireSessionLock(lockPath, {
                    username: config.username,
                    source: sessionSource,
                    instanceId
                })
            } catch (err) {
                updateState({ status: 'error', message: err?.message || String(err) })
                return { ok: false, reason: 'error', error: err?.message }
            }
            if (!lockRes.ok) {
                const msg = formatLockMessage(lockRes.holder)
                updateState({ status: 'offline', message: msg })
                return { ok: false, reason: 'session-locked', holder: lockRes.holder, message: msg }
            }
            if (lockRes.owns) {
                markLockOwned()
            }
        }

        try {
            const authMode = config.auth === 'microsoft' ? 'microsoft' : 'offline'
            const botOpts = {
                host: config.host,
                port: config.port,
                username: config.username,
                auth: authMode,
                version: config.version || '26.1'
            }
            if (authMode === 'microsoft') {
                if (config.profilesFolder) {
                    botOpts.profilesFolder = config.profilesFolder
                }
                botOpts.onMsaCode = (data) => {
                    if (seq !== connectSeq) return
                    const expiresIn = Number(data?.expires_in)
                    const msaCode = {
                        userCode: String(data?.user_code || ''),
                        verificationUri: String(data?.verification_uri || 'https://www.microsoft.com/link'),
                        expiresAt: Number.isFinite(expiresIn) && expiresIn > 0
                            ? Date.now() + expiresIn * 1000
                            : null
                    }
                    onMsaCode(msaCode)
                    updateState({
                        status: 'connecting',
                        msaCode,
                        authMismatch: false,
                        message: 'Menunggu verifikasi login Microsoft...'
                    })
                }
            }
            const instance = createBotFn(botOpts)
            bot = instance
            lastInstance = instance
            detachCommandTree()
            detachCommandTree = captureCommandTree(instance)
            detachTps()
            tpsTracker.reset()
            const onUpdateTime = (packet) => {
                if (bot !== instance) return
                tpsTracker.record(packet?.age ?? packet?.time)
            }
            if (typeof instance._client?.on === 'function') {
                instance._client.on('update_time', onUpdateTime)
                detachTps = () => {
                    try { instance._client.removeListener?.('update_time', onUpdateTime) } catch (_) {}
                }
            } else {
                detachTps = () => {}
            }

            const emitOnlineSnapshot = () => {
                if (!instance.players || typeof instance.players !== 'object') return
                const totalOnline = Object.keys(instance.players).filter((k) => String(k || '').trim().length > 0).length
                const list = extractOnlinePlayerList(instance)
                onOnlinePlayers(totalOnline)
                onOnlinePlayerList(list)
            }

            instance.once('spawn', () => {
                if (bot !== instance) return
                updateState({
                    status: 'online',
                    cooldownUntil: null,
                    msaCode: null,
                    authMismatch: false,
                    message: 'Connected'
                })
                emitOnlineSnapshot()
                const sbBal = parseBalanceFromScoreboard(instance)
                if (sbBal != null) onBalance(sbBal)
                clearBalanceTimer()
                const delay = Number.isFinite(config.balancePollDelayMs) ? config.balancePollDelayMs : 1500
                balanceTimer = setTimeout(() => {
                    balanceTimer = null
                    if (bot === instance) refreshBalance()
                }, delay)
            })

            instance.on('playerJoined', () => {
                if (bot !== instance || !instance.players) return
                emitOnlineSnapshot()
            })

            instance.on('playerLeft', () => {
                if (bot !== instance || !instance.players) return
                emitOnlineSnapshot()
            })

            instance.on('actionBar', (jsonMsg) => {
                if (bot !== instance) return
                const clean = stripMcFormatting(extractCompoundText(jsonMsg).join(' '))
                const bal = parseBalanceFromText(clean)
                if (bal != null) onBalance(bal)
            })

            instance.on('messagestr', (msg) => {
                if (bot !== instance) return
                const clean = stripMcFormatting(msg)
                if (!clean || isNoiseChat(clean)) return
                const bal = parseBalanceFromText(clean)
                if (bal != null) onBalance(bal)
                const online = parseOnlinePlayers(clean)
                if (online != null) onOnlinePlayers(online)
                onChat({ text: clean, kind: 'server', time: Date.now() })
            })

            instance.on('windowOpen', (win) => {
                if (bot !== instance || state.busy) return
                const title = stripMcFormatting(extractCompoundText(win?.title).join(' '))
                const size = win?.inventoryStart ?? 0
                onUnexpectedWindow({ title, size })
                try {
                    instance.closeWindow(win)
                } catch (_) {}
            })

            instance.on('kicked', (reason) => {
                if (lastInstance !== instance) return
                clearBalanceTimer()
                detachTps()
                detachTps = () => {}
                tpsTracker.reset()
                releaseLock()
                const cleanReason = stripMcFormatting(extractCompoundText(reason).join(' '))
                const cooldownSec = parseCooldownSeconds(reason)
                const authFailed = isAuthFailureReason(cleanReason)
                bot = null
                if (authFailed) {
                    updateState({
                        status: 'error',
                        busy: false,
                        cooldownUntil: null,
                        msaCode: null,
                        authMismatch: true,
                        message: 'Login ditolak server: akun Microsoft berlisensi diperlukan untuk mode online.'
                    })
                } else if (cooldownSec != null) {
                    updateState({
                        status: 'cooldown',
                        busy: false,
                        msaCode: null,
                        authMismatch: false,
                        cooldownUntil: Date.now() + cooldownSec * 1000,
                        message: `Kicked (cooldown ${cooldownSec}s): ${cleanReason}`
                    })
                } else {
                    updateState({
                        status: 'offline',
                        busy: false,
                        msaCode: null,
                        authMismatch: false,
                        cooldownUntil: null,
                        message: `Kicked: ${cleanReason || 'Disconnected by server'}`
                    })
                }
            })

            instance.on('end', () => {
                if (bot !== instance) return
                clearBalanceTimer()
                detachTps()
                detachTps = () => {}
                tpsTracker.reset()
                releaseLock()
                bot = null
                if (state.status !== 'cooldown' && state.status !== 'error') {
                    updateState({
                        status: 'offline',
                        busy: false,
                        msaCode: null,
                        message: 'Disconnected'
                    })
                }
            })

            instance.on('error', (err) => {
                if (lastInstance !== instance) return
                const errMsg = err?.message || String(err)
                const authFailed = isAuthFailureReason(errMsg)
                updateState({
                    status: 'error',
                    busy: false,
                    msaCode: null,
                    authMismatch: authFailed,
                    message: authFailed
                        ? 'Autentikasi Microsoft gagal: pastikan akun memiliki lisensi Minecraft Java.'
                        : errMsg
                })
            })

            return { ok: true }
        } catch (err) {
            bot = null
            releaseLock()
            updateState({ status: 'error', message: err?.message || String(err) })
            return { ok: false, reason: 'error', error: err?.message }
        }
    }

    function disconnect() {
        connectSeq++
        clearBalanceTimer()
        detachCommandTree()
        detachCommandTree = () => {}
        detachTps()
        detachTps = () => {}
        tpsTracker.reset()
        releaseLock()
        const current = bot
        bot = null
        lastInstance = null
        onOnlinePlayerList([])
        if (current) {
            try {
                current.quit()
            } catch (_) {}
        }
        updateState({ status: 'offline', busy: false, msaCode: null, authMismatch: false, message: 'Offline' })
    }

    function sendChat(rawMessage) {
        const msg = String(rawMessage || '').trim()
        if (!msg) return { ok: false, reason: 'empty' }
        if (!bot || state.status !== 'online') {
            return { ok: false, reason: 'offline', message: 'Not connected to server.' }
        }
        if (state.busy && msg.startsWith('/')) {
            return { ok: false, reason: 'busy', message: 'Sync in progress; commands are locked.' }
        }
        try {
            bot.chat(msg)
            onChat({ text: `> ${msg}`, kind: 'self', time: Date.now() })
            return { ok: true }
        } catch (err) {
            return { ok: false, reason: 'error', message: err?.message || String(err) }
        }
    }

    function syncCooldownExpiry() {
        if (state.status === 'cooldown' && state.cooldownUntil && Date.now() >= state.cooldownUntil) {
            updateState({
                status: 'offline',
                cooldownUntil: null,
                message: 'Cooldown finished.'
            })
        }
    }

    function getState() {
        syncCooldownExpiry()
        return { ...state }
    }

    return {
        connect,
        disconnect,
        sendChat,
        setBusy,
        refreshBalance,
        getTps: () => tpsTracker.getTps(),
        getInventory: () => extractBotInventory(bot),
        getBot: () => bot,
        getState
    }
}
