import { createElement as h, useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { Box, useApp, useStdout, useStdin } from 'ink'
import { useSafeInput } from './useSafeInput.js'
import { createMcClient } from '../mc/connection.js'
import { crawlShop } from '../services/shop.js'
import { syncJobsInfo, fetchJobsQuests, fetchJobsStats, parseJobsQuestsWindow } from '../services/jobs.js'
import { rankActivities, evaluateQuests } from '../services/economy.js'
import { computeCrawlDrift, saveDriftForKind } from '../services/discovery.js'
import { dataPath, writeJsonAtomic, savePlayerState } from '../storage.js'
import { getIcons, formatTabLabel } from './icons.js'
import { ENABLE_SGR_MOUSE, DISABLE_SGR_MOUSE, consumeSgrMouseBuffer, hitTestTabBar } from './mouse.js'
import { Header } from './components/Header.js'
import { TabBar } from './components/TabBar.js'
import { Footer } from './components/Footer.js'
import { ChatTab } from './tabs/ChatTab.js'
import { QuestsTab } from './tabs/QuestsTab.js'
import { ShopTab } from './tabs/ShopTab.js'
import { JobsTab } from './tabs/JobsTab.js'
import { RankTab } from './tabs/RankTab.js'
import { SyncTab } from './tabs/SyncTab.js'

const TABS = ['Chat', 'Quests', 'Shop', 'Jobs', 'Rank', 'Sync']
const MAX_CHAT = 200
const MAX_SYNC_LOG = 100
const TAB_BAR_ROW = 4
const CONTENT_START_ROW = 6

export function App({
    config,
    offlineOnly = false,
    initialData,
    initialMouse = false,
    nerdIcons = false,
    onClientReady,
    onMouseChange
}) {
    const { exit } = useApp()
    const { stdout } = useStdout()
    const { stdin, isRawModeSupported } = useStdin()
    const width = stdout?.columns || 100
    const height = stdout?.rows || 30
    const contentHeight = Math.max(8, height - 9)

    const icons = useMemo(() => getIcons(Boolean(nerdIcons)), [nerdIcons])
    const tabLabels = useMemo(
        () => TABS.map((label, idx) => formatTabLabel(idx, label, icons.tabs?.[label.toLowerCase()] || '')),
        [icons]
    )

    const [activeTab, setActiveTab] = useState(offlineOnly ? 2 : 0)
    const [inputFocused, setInputFocused] = useState(false)
    const [mouseEnabled, setMouseEnabled] = useState(Boolean(initialMouse))
    const [mouseEvents, setMouseEvents] = useState(null)
    const [mcState, setMcState] = useState({
        status: 'offline',
        username: config.username || '',
        host: config.host,
        port: config.port,
        message: offlineOnly ? 'Offline mode' : 'Initializing...',
        cooldownUntil: null,
        busy: false
    })
    const [cooldownLeft, setCooldownLeft] = useState(0)
    const [balance, setBalance] = useState(initialData?.playerState?.balance ?? null)
    const [onlinePlayers, setOnlinePlayers] = useState(null)
    const [chatLog, setChatLog] = useState([])
    const [syncLog, setSyncLog] = useState([])
    const [toast, setToast] = useState('')
    const [datasets, setDatasets] = useState(initialData)
    const [quests, setQuests] = useState(() => parseJobsQuestsWindow(initialData?.jobsQuests?.windows?.[0]))
    const evaluatedQuests = useMemo(
        () => evaluateQuests(quests, datasets.shopNormalized || [], datasets.jobsInfo || { jobs: {} }),
        [quests, datasets.shopNormalized, datasets.jobsInfo]
    )

    const clientRef = useRef(null)
    const toastTimerRef = useRef(null)
    const mouseSeqRef = useRef(0)
    const mouseBufferRef = useRef('')
    const onClientReadyRef = useRef(onClientReady)
    onClientReadyRef.current = onClientReady
    const onMouseChangeRef = useRef(onMouseChange)
    onMouseChangeRef.current = onMouseChange
    const datasetsRef = useRef(initialData)
    datasetsRef.current = datasets

    const showToast = useCallback((msg) => {
        setToast(msg)
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
        toastTimerRef.current = setTimeout(() => setToast(''), 4000)
    }, [])

    const handleBalance = useCallback((val) => {
        if (typeof val !== 'number' || !Number.isFinite(val)) return
        setBalance(val)
        try { savePlayerState(val) } catch (_) {}
    }, [])

    const appendChat = useCallback((entry) => {
        setChatLog((prev) => [...prev.slice(-(MAX_CHAT - 1)), entry])
    }, [])

    const appendSyncLog = useCallback((line) => {
        const stamped = `${new Date().toLocaleTimeString('en-GB', { hour12: false })} ${line}`
        setSyncLog((prev) => [...prev.slice(-(MAX_SYNC_LOG - 1)), stamped])
    }, [])

    const switchTab = useCallback((nextIdx) => {
        setActiveTab(nextIdx)
        setInputFocused(false)
        setMouseEvents(null)
    }, [])

    useEffect(() => {
        setInputFocused(false)
        setMouseEvents(null)
    }, [activeTab])

    const safeWriteStdout = useCallback((seq) => {
        if (!stdout || stdout.destroyed || stdout.writableEnded) return
        try { stdout.write(seq) } catch (_) {}
    }, [stdout])

    useEffect(() => {
        if (!isRawModeSupported) return
        if (mouseEnabled) {
            safeWriteStdout(ENABLE_SGR_MOUSE)
            onMouseChangeRef.current?.(true)
            return () => {
                safeWriteStdout(DISABLE_SGR_MOUSE)
                onMouseChangeRef.current?.(false)
            }
        }
        onMouseChangeRef.current?.(false)
    }, [mouseEnabled, isRawModeSupported, safeWriteStdout])

    useEffect(() => {
        if (!mouseEnabled || !isRawModeSupported || !stdin) {
            mouseBufferRef.current = ''
            return
        }
        const onData = (chunk) => {
            const { events, rest } = consumeSgrMouseBuffer(mouseBufferRef.current, chunk.toString('utf8'))
            mouseBufferRef.current = rest
            const tabEvents = []
            for (const ev of events) {
                if (ev.type === 'release') continue
                if (ev.type === 'press' && ev.button === 0) {
                    const tabIdx = hitTestTabBar(ev.x, ev.y, TAB_BAR_ROW, tabLabels)
                    if (tabIdx >= 0) {
                        switchTab(tabIdx)
                        return
                    }
                }
                tabEvents.push(ev)
            }
            if (tabEvents.length) {
                mouseSeqRef.current += 1
                setMouseEvents({ events: tabEvents, seq: mouseSeqRef.current })
            }
        }
        stdin.on('data', onData)
        return () => stdin.removeListener('data', onData)
    }, [mouseEnabled, isRawModeSupported, stdin, tabLabels, switchTab])

    useEffect(() => {
        const client = createMcClient(config, {
            onState: (next) => {
                setMcState(next)
                if (next.message && next.status !== 'online') {
                    showToast(next.message)
                }
            },
            onChat: appendChat,
            onBalance: handleBalance,
            onOnlinePlayers: setOnlinePlayers,
            onUnexpectedWindow: ({ title, size }) => {
                appendChat({
                    text: `[GUI closed] "${title || 'Window'}" (${size} slots) - interactive chest GUIs are disabled.`,
                    kind: 'system',
                    time: Date.now()
                })
                showToast(`Closed unexpected GUI: ${title || 'Window'}`)
            }
        }, { sessionSource: 'tui' })
        clientRef.current = client
        if (onClientReadyRef.current) onClientReadyRef.current(client)

        if (!offlineOnly) {
            client.connect()
        }

        return () => {
            if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
            client.disconnect()
        }
    }, [config, offlineOnly, appendChat, handleBalance, showToast])

    useEffect(() => {
        if (mcState.status !== 'cooldown' || !mcState.cooldownUntil) {
            setCooldownLeft(0)
            return
        }
        const tick = () => {
            const left = Math.max(0, Math.ceil((mcState.cooldownUntil - Date.now()) / 1000))
            setCooldownLeft(left)
            if (left === 0) {
                clientRef.current?.getState()
                setMcState((prev) => (prev.status === 'cooldown'
                    ? { ...prev, status: 'offline', cooldownUntil: null, message: 'Cooldown finished. Press [c] to connect.' }
                    : prev))
            }
        }
        tick()
        const id = setInterval(tick, 1000)
        return () => clearInterval(id)
    }, [mcState.status, mcState.cooldownUntil])

    const handleConnect = useCallback(async () => {
        if (!clientRef.current) return
        const res = await clientRef.current.connect()
        if (!res.ok) {
            showToast(res.message || res.error || `Cannot connect (${res.reason})`)
        }
    }, [showToast])

    const handleSendChat = useCallback((msg) => {
        if (!clientRef.current) return { ok: false, reason: 'offline' }
        const res = clientRef.current.sendChat(msg)
        if (!res.ok && res.message) showToast(res.message)
        return res
    }, [showToast])

    const runSync = useCallback(async (kind) => {
        const client = clientRef.current
        const bot = client?.getBot()
        const curState = client?.getState()
        if (!bot || curState?.status !== 'online') {
            showToast('Connect online first ([c]) before syncing.')
            return
        }
        if (curState?.busy) {
            showToast('Another sync is already running.')
            return
        }

        const cmds = {
            shop: '/shop',
            jobs: '/jobs',
            quests: '/quests',
            riwayat: '/riwayat',
            bal: '/bal',
            baltop: '/baltop',
            ...(config?.commands || {})
        }
        client.setBusy(true)
        try {
            if (kind === 'shop') {
                appendSyncLog(`Starting ${cmds.shop} full crawl...`)
                const prevCount = (datasetsRef.current.shopNormalized || []).length
                const prevSections = datasetsRef.current.driftState?.shop?.sections || []
                const { catalog, normalized, prevSnapshot, sectionsDiscovered = [] } = await crawlShop(bot, {
                    onProgress: appendSyncLog,
                    onBalance: handleBalance,
                    shopCmd: cmds.shop
                })
                const ranking = rankActivities(normalized, datasetsRef.current.jobsInfo)
                writeJsonAtomic(dataPath('activity_ranking.json'), ranking)
                const drift = computeCrawlDrift({ kind: 'shop', prevCount, nextCount: normalized.length, prevSections, nextSections: sectionsDiscovered })
                const driftState = saveDriftForKind(dataPath('drift_state.json'), 'shop', drift, sectionsDiscovered.length > 0 ? { sections: sectionsDiscovered } : {})
                for (const w of drift.warnings) appendSyncLog(`[DRIFT] ${w}`)
                setDatasets((prev) => ({
                    ...prev,
                    shopCatalog: catalog,
                    shopNormalized: normalized,
                    shopHistoryPrev: prevSnapshot ?? null,
                    ranking,
                    driftState
                }))
                showToast(`Shop synced: ${catalog.length} items`)
            } else if (kind === 'jobs') {
                appendSyncLog(`Starting ${cmds.jobs} browse + info + stats sync...`)
                const prevCount = Object.keys(datasetsRef.current.jobsInfo?.jobs || {}).length
                const { jobsCatalog, jobsInfo } = await syncJobsInfo(bot, { onProgress: appendSyncLog, jobsCmd: cmds.jobs })
                let jobsStats = datasetsRef.current.jobsStats
                try {
                    jobsStats = await fetchJobsStats(bot, { onProgress: appendSyncLog, jobsCmd: cmds.jobs })
                } catch (statsErr) {
                    appendSyncLog(`[JOBS-STATS] ${statsErr.message}`)
                }
                const ranking = rankActivities(datasetsRef.current.shopNormalized, jobsInfo)
                writeJsonAtomic(dataPath('activity_ranking.json'), ranking)
                const drift = computeCrawlDrift({ kind: 'jobs', prevCount, nextCount: Object.keys(jobsInfo.jobs || {}).length })
                const driftState = saveDriftForKind(dataPath('drift_state.json'), 'jobs', drift)
                for (const w of drift.warnings) appendSyncLog(`[DRIFT] ${w}`)
                setDatasets((prev) => ({ ...prev, jobsCatalog, jobsInfo, jobsStats, ranking, driftState }))
                showToast(`Jobs synced: ${Object.keys(jobsInfo.jobs).length} jobs`)
            } else if (kind === 'quests') {
                appendSyncLog(`Refreshing ${cmds.jobs} quests...`)
                const prevCount = quests.length
                const { raw, quests: parsed } = await fetchJobsQuests(bot, { jobsCmd: cmds.jobs })
                setQuests(parsed)
                const drift = computeCrawlDrift({ kind: 'quests', prevCount, nextCount: parsed.length })
                const driftState = saveDriftForKind(dataPath('drift_state.json'), 'quests', drift)
                for (const w of drift.warnings) appendSyncLog(`[DRIFT] ${w}`)
                setDatasets((prev) => ({ ...prev, jobsQuests: raw, driftState }))
                appendSyncLog(`[QUESTS] Loaded ${parsed.length} quests.`)
                showToast(`Quests refreshed: ${parsed.length}`)
            }
        } catch (err) {
            const msg = err?.message || String(err)
            appendSyncLog(`[ERROR] ${msg}`)
            showToast(`Sync failed: ${msg}`)
        } finally {
            client.setBusy(false)
            if (kind !== 'shop') {
                client.refreshBalance?.()
            }
        }
    }, [appendSyncLog, config?.commands, handleBalance, quests.length, showToast])

    const handleExit = useCallback(() => {
        if (mouseEnabled && isRawModeSupported) {
            safeWriteStdout(DISABLE_SGR_MOUSE)
        }
        clientRef.current?.disconnect()
        exit()
    }, [mouseEnabled, isRawModeSupported, safeWriteStdout, exit])

    useSafeInput((input, key) => {
        if (key.ctrl && input === 'c') {
            handleExit()
            return
        }
        if (inputFocused) return
        if (input === 'q') {
            handleExit()
            return
        }
        if (input === 'm') {
            setMouseEnabled((prev) => {
                const next = !prev
                showToast(next
                    ? (isRawModeSupported ? 'Mouse ON (Shift+drag to copy)' : 'Mouse unavailable (non-TTY)')
                    : 'Mouse OFF')
                return next
            })
            return
        }
        if (key.tab) {
            switchTab((activeTab + 1) % TABS.length)
            return
        }
        if (input >= '1' && input <= '6') {
            switchTab(Number(input) - 1)
            return
        }
        if (input === 'c') {
            handleConnect()
        }
    })

    const hintsByTab = [
        'Chat: [i/Enter] type [Esc] back [1-6] tabs [c] conn [m] mouse [q] quit',
        'Quests: [j/k] sel [r] refresh [1-6] tabs [c] conn [m] mouse [q] quit',
        'Shop: [/] find [f] filter [o/O] sort [j/k] sel [m] mouse [q] quit',
        'Jobs: [Left/Right] job [a] act [o/O] sort [j/k] sel [m] mouse [q] quit',
        'Rank: [r] rank [b] arb [p] bonus [a] active [o/O] sort [m] mouse [q] quit',
        'Sync: [s] shop [j] jobs+rank [u] quests [c] conn [m] mouse [q] quit'
    ]

    const innerWidth = Math.max(20, width - 4)
    let body = null
    if (activeTab === 0) {
        body = h(ChatTab, {
            chatLog,
            height: contentHeight,
            width: innerWidth,
            online: mcState.status === 'online',
            busy: mcState.busy,
            onSend: handleSendChat,
            setInputFocused,
            mouseEvents
        })
    } else if (activeTab === 1) {
        body = h(QuestsTab, {
            quests: evaluatedQuests,
            height: contentHeight,
            width: innerWidth,
            online: mcState.status === 'online',
            busy: mcState.busy,
            onRefresh: () => runSync('quests'),
            icons,
            mouseEvents,
            contentStartRow: CONTENT_START_ROW
        })
    } else if (activeTab === 2) {
        body = h(ShopTab, {
            items: datasets.shopNormalized || [],
            shopCatalog: datasets.shopCatalog || [],
            shopHistoryPrev: datasets.shopHistoryPrev || null,
            height: contentHeight,
            width: innerWidth,
            setInputFocused,
            icons,
            mouseEvents,
            contentStartRow: CONTENT_START_ROW
        })
    } else if (activeTab === 3) {
        body = h(JobsTab, {
            jobsCatalog: datasets.jobsCatalog,
            jobsInfo: datasets.jobsInfo,
            jobsStats: datasets.jobsStats || null,
            height: contentHeight,
            width: innerWidth,
            icons,
            mouseEvents,
            contentStartRow: CONTENT_START_ROW
        })
    } else if (activeTab === 4) {
        body = h(RankTab, {
            shopNormalized: datasets.shopNormalized || [],
            jobsInfo: datasets.jobsInfo || { jobs: {} },
            recipes: datasets.recipes || [],
            height: contentHeight,
            width: innerWidth,
            icons,
            mouseEvents,
            contentStartRow: CONTENT_START_ROW
        })
    } else {
        body = h(SyncTab, {
            syncLog,
            online: mcState.status === 'online',
            busy: mcState.busy,
            height: contentHeight,
            width: innerWidth,
            onSync: runSync,
            mouseEvents,
            contentStartRow: CONTENT_START_ROW
        })
    }

    return h(
        Box,
        { flexDirection: 'column', width },
        h(Header, { state: mcState, balance, onlinePlayers, cooldownLeft, width, icons, mouseEnabled }),
        h(TabBar, { tabs: TABS, activeTab, icons }),
        h(
            Box,
            {
                flexDirection: 'column',
                borderStyle: 'single',
                borderColor: 'gray',
                paddingX: 1,
                height: contentHeight + 2,
                width
            },
            body
        ),
        h(Footer, { hints: hintsByTab[activeTab], toast })
    )
}
