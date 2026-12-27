import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { clearPrivateCache, fetchCachedDataset, fetchJson, postJson, setCacheScope, subscribeEvents } from './api.js'
import { UI_DEFAULTS, UI_LIMITS, applyTheme, computePaneWidths, loadUiPrefs, saveUiPref, loadViewState, saveViewState } from './uiPrefs.js'
import { TopBar } from './components/TopBar.jsx'
import { Sidebar } from './components/Sidebar.jsx'
import { SplitHandle } from './components/SplitHandle.jsx'
import { Toast } from './components/Toast.jsx'
import { Copy, ExternalLink } from 'lucide-react'
import { AuthModal } from './components/AuthModal.jsx'
import { Button, Sheet } from './components/ui/index.js'

const ShopView = lazy(() => import('./views/ShopView.jsx').then((m) => ({ default: m.ShopView })))
const JobsView = lazy(() => import('./views/JobsView.jsx').then((m) => ({ default: m.JobsView })))
const RankArbView = lazy(() => import('./views/RankArbView.jsx').then((m) => ({ default: m.RankArbView })))
const QuestsView = lazy(() => import('./views/QuestsView.jsx').then((m) => ({ default: m.QuestsView })))
const RiwayatView = lazy(() => import('./views/RiwayatView.jsx').then((m) => ({ default: m.RiwayatView })))
const LeaderboardView = lazy(() => import('./views/LeaderboardView.jsx').then((m) => ({ default: m.LeaderboardView })))
const ChatView = lazy(() => import('./views/ChatView.jsx').then((m) => ({ default: m.ChatView })))
const SyncView = lazy(() => import('./views/SyncView.jsx').then((m) => ({ default: m.SyncView })))
const AccountView = lazy(() => import('./views/AccountView.jsx').then((m) => ({ default: m.AccountView })))
const AdminView = lazy(() => import('./views/AdminView.jsx').then((m) => ({ default: m.AdminView })))

function isTypingTarget(target) {
    if (!target) return false
    const tag = String(target.tagName || '').toLowerCase()
    return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable
}

const VALID_VIEWS = ['shop', 'jobs', 'rank', 'riwayat', 'quests', 'leaderboard', 'chat', 'sync', 'account', 'admin']
const PUBLIC_VIEWS = new Set(['shop', 'jobs', 'rank', 'quests', 'leaderboard'])
const ACTIVE_ONLY_VIEWS = new Set(['riwayat', 'chat', 'sync'])
const APP_VIEW_DEFAULTS = { activeView: 'shop', includeJobs: true, activeOnly: false }

function isViewAllowed(view, user) {
    if (PUBLIC_VIEWS.has(view)) return true
    if (!user) return false
    if (view === 'account') return true
    if (ACTIVE_ONLY_VIEWS.has(view)) return user.status === 'active'
    if (view === 'admin') return user.role === 'admin' && user.status === 'active'
    return false
}

export default function App() {
    const initialPrefs = useMemo(() => loadUiPrefs(), [])
    const initialViewState = useMemo(() => loadViewState('app', APP_VIEW_DEFAULTS), [])
    const initialArbOpts = {
        includeJobs: typeof initialViewState.includeJobs === 'boolean' ? initialViewState.includeJobs : true,
        activeOnly: typeof initialViewState.activeOnly === 'boolean' ? initialViewState.activeOnly : false
    }
    const [activeView, setActiveView] = useState(
        VALID_VIEWS.includes(initialViewState.activeView) ? initialViewState.activeView : 'shop'
    )
    const [density, setDensity] = useState(initialPrefs.density)
    const [theme, setTheme] = useState(initialPrefs.theme)
    const [sidebarW, setSidebarW] = useState(initialPrefs.sidebarW)
    const [sidebarCollapsed, setSidebarCollapsed] = useState(initialPrefs.sidebarCollapsed)
    const [inspectorW, setInspectorW] = useState(initialPrefs.inspectorW)
    const [inspectorOpen, setInspectorOpen] = useState(false)
    const [viewportW, setViewportW] = useState(
        typeof window !== 'undefined' ? window.innerWidth : 1280
    )

    const [user, setUser] = useState(null)
    const [authReady, setAuthReady] = useState(false)
    const [authModalOpen, setAuthModalOpen] = useState(false)
    const [state, setState] = useState(null)
    const [backendOffline, setBackendOffline] = useState(false)
    const [cooldownLeft, setCooldownLeft] = useState(0)
    const [connecting, setConnecting] = useState(false)
    const [toast, setToast] = useState(null)

    const [shopData, setShopData] = useState(null)
    const [jobsData, setJobsData] = useState(null)
    const [questsData, setQuestsData] = useState(null)
    const [rankData, setRankData] = useState(null)
    const [arbData, setArbData] = useState(null)
    const [riwayatData, setRiwayatData] = useState(null)
    const [leaderboardData, setLeaderboardData] = useState(null)
    const [arbOpts, setArbOpts] = useState(initialArbOpts)
    const [messages, setMessages] = useState([])
    const [syncLogs, setSyncLogs] = useState([])
    const [adminRefreshTick, setAdminRefreshTick] = useState(0)

    const toastTimerRef = useRef(null)
    const arbOptsRef = useRef(initialArbOpts)
    const reqSeqRef = useRef({ shop: 0, jobs: 0, quests: 0, rank: 0, arbitrage: 0, riwayat: 0, leaderboard: 0 })
    const authEpochRef = useRef(0)
    const rankToggleSeqRef = useRef(0)
    const wasSseErrorRef = useRef(false)
    const userRef = useRef(null)

    useEffect(() => () => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    }, [])

    const isActive = Boolean(user && user.status === 'active')
    const isAdmin = Boolean(isActive && user.role === 'admin')
    const isGuest = !isActive

    useEffect(() => {
        userRef.current = user
        setCacheScope(user?.id || 'guest')
    }, [user])

    useEffect(() => {
        if (!authReady) return
        if (!isViewAllowed(activeView, user)) {
            setActiveView(user && user.status !== 'active' ? 'account' : 'shop')
        }
    }, [authReady, activeView, user])

    const showToast = useCallback((message, kind = 'info') => {
        setToast({ message, kind })
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
        toastTimerRef.current = setTimeout(() => setToast(null), 4000)
    }, [])

    useEffect(() => {
        applyTheme(theme)
    }, [theme])

    const handleDensityChange = useCallback((next) => {
        setDensity(next)
        saveUiPref('density', next)
    }, [])

    const handleThemeChange = useCallback((next) => {
        const safe = next === 'light' ? 'light' : 'dark'
        setTheme(safe)
        saveUiPref('theme', safe)
        applyTheme(safe)
    }, [])

    const handleSidebarResize = useCallback((next) => {
        setSidebarW(next)
        saveUiPref('sidebar_w', next)
    }, [])

    const handleInspectorResize = useCallback((next) => {
        setInspectorW(next)
        saveUiPref('inspector_w', next)
    }, [])

    const handleToggleSidebar = useCallback(() => {
        setSidebarCollapsed((prev) => {
            const next = !prev
            saveUiPref('sidebar_collapsed', next)
            return next
        })
    }, [])

    useEffect(() => {
        const onResize = () => setViewportW(window.innerWidth)
        window.addEventListener('resize', onResize)
        return () => window.removeEventListener('resize', onResize)
    }, [])

    useEffect(() => {
        const onKeyDown = (ev) => {
            if (window.innerWidth < 768) return
            if (isTypingTarget(ev.target)) return
            if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && ev.key.toLowerCase() === 'b') {
                ev.preventDefault()
                handleToggleSidebar()
            }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [handleToggleSidebar])

    const handleChangeView = useCallback((nextView) => {
        setActiveView(nextView)
        setInspectorOpen(false)
        saveViewState('app', {
            activeView: nextView,
            includeJobs: arbOptsRef.current.includeJobs,
            activeOnly: arbOptsRef.current.activeOnly
        })
    }, [])

    const loadDataset = useCallback(async (kind, optsOverride = null, signal = undefined) => {
        const seq = (reqSeqRef.current[kind] || 0) + 1
        reqSeqRef.current[kind] = seq
        const epoch = authEpochRef.current
        const opts = optsOverride || arbOptsRef.current
        const curActive = Boolean(userRef.current && userRef.current.status === 'active')
        const isStale = () => signal?.aborted || authEpochRef.current !== epoch || reqSeqRef.current[kind] !== seq
        const fetchOpts = signal ? { signal } : {}
        try {
            let res = null
            if (kind === 'shop') {
                res = await fetchCachedDataset('shop', '/api/shop', fetchOpts)
                if (isStale()) return 'stale'
                setShopData(res.data)
            } else if (kind === 'jobs') {
                res = await fetchCachedDataset('jobs', '/api/jobs', fetchOpts)
                if (isStale()) return 'stale'
                setJobsData(res.data)
            } else if (kind === 'quests') {
                res = await fetchCachedDataset('quests', '/api/quests', fetchOpts)
                if (isStale()) return 'stale'
                setQuestsData(res.data)
            } else if (kind === 'rank') {
                const effActiveOnly = curActive ? opts.activeOnly : false
                res = await fetchCachedDataset(`rank_${effActiveOnly}`, `/api/rank?activeOnly=${effActiveOnly}`, fetchOpts)
                if (isStale()) return 'stale'
                setRankData(res.data)
            } else if (kind === 'arbitrage') {
                const effActiveOnly = curActive ? opts.activeOnly : false
                const { includeJobs } = opts
                res = await fetchCachedDataset(
                    `arbitrage_${includeJobs}_${effActiveOnly}`,
                    `/api/arbitrage?includeJobs=${includeJobs}&activeOnly=${effActiveOnly}`,
                    fetchOpts
                )
                if (isStale()) return 'stale'
                setArbData(res.data)
            } else if (kind === 'riwayat') {
                if (!curActive) {
                    setRiwayatData(null)
                    return 'skipped'
                }
                res = await fetchCachedDataset('riwayat', '/api/riwayat', fetchOpts)
                if (isStale()) return 'stale'
                setRiwayatData(res.data)
            } else if (kind === 'leaderboard') {
                res = await fetchCachedDataset('leaderboard', '/api/leaderboard', fetchOpts)
                if (isStale()) return 'stale'
                setLeaderboardData(res.data)
            }
            if (res?.offline) {
                setBackendOffline(true)
                return 'offline'
            }
            return 'ok'
        } catch (err) {
            if (err?.name === 'AbortError' || isStale()) return 'stale'
            if (err?.status === 401 || err?.status === 403) return 'denied'
            setBackendOffline(true)
            return 'error'
        }
    }, [])

    const loadChatAndLogs = useCallback(async (signal = undefined) => {
        const epoch = authEpochRef.current
        if (!(userRef.current && userRef.current.status === 'active')) {
            setMessages([])
            setSyncLogs([])
            return
        }
        const fetchOpts = signal ? { signal } : {}
        try {
            const [chatRes, logRes] = await Promise.all([
                fetchJson('/api/chat', fetchOpts),
                fetchJson('/api/sync/logs', fetchOpts)
            ])
            if (signal?.aborted || authEpochRef.current !== epoch) return
            setMessages(chatRes.messages || [])
            setSyncLogs(logRes.logs || [])
        } catch (_) {}
    }, [])

    const loadAllInitial = useCallback(async (signal = undefined) => {
        const epoch = authEpochRef.current
        try {
            const st = await fetchJson('/api/state', signal ? { signal } : {})
            if (signal?.aborted || authEpochRef.current !== epoch) return
            setState(st)
            if (st?.user !== undefined) {
                setUser(st.user || null)
                userRef.current = st.user || null
                setCacheScope(st.user?.id || 'guest')
            }
            setBackendOffline(false)
        } catch (err) {
            if (err?.name === 'AbortError' || signal?.aborted || authEpochRef.current !== epoch) return
            setBackendOffline(true)
        } finally {
            if (!signal?.aborted && authEpochRef.current === epoch) {
                setAuthReady(true)
            }
        }

        if (signal?.aborted || authEpochRef.current !== epoch) return
        await Promise.all([
            loadDataset('shop', null, signal),
            loadDataset('jobs', null, signal),
            loadDataset('quests', null, signal),
            loadDataset('rank', null, signal),
            loadDataset('arbitrage', null, signal),
            loadDataset('riwayat', null, signal),
            loadDataset('leaderboard', null, signal)
        ])

        if (signal?.aborted || authEpochRef.current !== epoch) return
        await loadChatAndLogs(signal)
    }, [loadDataset, loadChatAndLogs])

    const sseKey = user ? `${user.id}:${user.status}:${user.role}` : 'guest'

    useEffect(() => {
        const controller = new AbortController()
        void loadAllInitial(controller.signal)
        const unsubscribe = subscribeEvents({
            onOpen: () => {
                setBackendOffline(false)
                if (wasSseErrorRef.current) {
                    wasSseErrorRef.current = false
                    void loadAllInitial(controller.signal)
                }
            },
            onState: (next) => {
                setState(next)
                if (next?.user !== undefined) {
                    setUser(next.user || null)
                    userRef.current = next.user || null
                }
                setBackendOffline(false)
            },
            onPublicState: (pub) => {
                setState((prev) => {
                    if (!prev) return pub
                    const curActive = Boolean(userRef.current && userRef.current.status === 'active')
                    const shared = {
                        guestOnline: pub.guestOnline,
                        guestOnlinePlayers: pub.guestOnlinePlayers,
                        guestOnlinePlayerList: pub.guestOnlinePlayerList,
                        proxyUp: pub.proxyUp,
                        registrationEnabled: pub.registrationEnabled,
                        ...(pub.dataSource !== undefined ? { dataSource: pub.dataSource } : {}),
                        ...(pub.bridgeEnabled !== undefined ? { bridgeEnabled: pub.bridgeEnabled } : {}),
                        ...(pub.bridgeOnline !== undefined ? { bridgeOnline: pub.bridgeOnline } : {}),
                        ...(pub.bridgeApiVersion !== undefined ? { bridgeApiVersion: pub.bridgeApiVersion } : {}),
                        ...(pub.serverTps !== undefined ? { serverTps: pub.serverTps } : {})
                    }
                    if (!curActive) {
                        return {
                            ...prev,
                            ...shared,
                            ...(pub.syncedAt !== undefined ? { syncedAt: pub.syncedAt } : {}),
                            counts: pub.counts
                        }
                    }
                    const nextSyncedAt = pub.syncedAt
                        ? {
                            ...(prev.syncedAt || {}),
                            ...(pub.syncedAt.shop !== undefined ? { shop: pub.syncedAt.shop } : {}),
                            ...(pub.syncedAt.shopChecked !== undefined ? { shopChecked: pub.syncedAt.shopChecked } : {}),
                            ...(pub.syncedAt.jobs !== undefined ? { jobs: pub.syncedAt.jobs } : {}),
                            ...(pub.syncedAt.serverQuests !== undefined ? { serverQuests: pub.syncedAt.serverQuests } : {}),
                            ...(pub.syncedAt.baltop !== undefined ? { baltop: pub.syncedAt.baltop } : {}),
                            ...(pub.syncedAt.jobsToplist !== undefined ? { jobsToplist: pub.syncedAt.jobsToplist } : {})
                        }
                        : prev.syncedAt
                    const nextCounts = pub.counts
                        ? {
                            ...(prev.counts || {}),
                            ...(pub.counts.shop !== undefined ? { shop: pub.counts.shop } : {}),
                            ...(pub.counts.jobs !== undefined ? { jobs: pub.counts.jobs } : {}),
                            ...(pub.counts.ranking !== undefined ? { ranking: pub.counts.ranking } : {}),
                            ...(pub.counts.leaderboard !== undefined ? { leaderboard: pub.counts.leaderboard } : {})
                        }
                        : prev.counts
                    return {
                        ...prev,
                        ...shared,
                        ...(nextSyncedAt !== undefined ? { syncedAt: nextSyncedAt } : {}),
                        ...(nextCounts !== undefined ? { counts: nextCounts } : {})
                    }
                })
                setBackendOffline(false)
            },
            onChat: (entry) => {
                setMessages((prev) => [...prev.slice(-199), entry])
            },
            onSyncLog: (payload) => {
                if (payload?.line) {
                    setSyncLogs((prev) => [...prev.slice(-99), payload.line])
                }
            },
            onDatasetUpdated: (payload) => {
                const k = payload?.kind
                if (k === 'shop') {
                    void loadDataset('shop')
                    void loadDataset('rank')
                    void loadDataset('arbitrage')
                    void loadDataset('quests')
                    showToast('Data Shop diperbarui', 'success')
                } else if (k === 'jobs') {
                    void loadDataset('jobs')
                    void loadDataset('rank')
                    void loadDataset('arbitrage')
                    void loadDataset('quests')
                    showToast('Data Jobs diperbarui', 'success')
                } else if (k === 'quests') {
                    void loadDataset('quests')
                    showToast('Data Quests diperbarui', 'success')
                } else if (k === 'riwayat') {
                    void loadDataset('riwayat')
                    showToast('Data Riwayat diperbarui', 'success')
                } else if (k === 'leaderboard') {
                    void loadDataset('leaderboard')
                    showToast('Data Leaderboard diperbarui', 'success')
                }
            },
            onAdminUsersUpdated: () => {
                setAdminRefreshTick((n) => n + 1)
            },
            onError: () => {
                wasSseErrorRef.current = true
                setBackendOffline(true)
            }
        })
        return () => {
            controller.abort()
            unsubscribe()
        }
    }, [sseKey, loadAllInitial, loadChatAndLogs, loadDataset, showToast])

    useEffect(() => {
        const mcState = state?.mcState
        if (mcState?.status !== 'cooldown' || !mcState?.cooldownUntil) {
            setCooldownLeft(0)
            return
        }
        const targetUntil = mcState.cooldownUntil
        const tick = () => {
            const left = Math.max(0, Math.ceil((targetUntil - Date.now()) / 1000))
            setCooldownLeft(left)
            if (left === 0) {
                setState((prev) => {
                    if (!prev || prev.mcState?.status !== 'cooldown' || prev.mcState?.cooldownUntil !== targetUntil) {
                        return prev
                    }
                    return {
                        ...prev,
                        mcState: {
                            ...prev.mcState,
                            status: 'offline',
                            cooldownUntil: null,
                            message: 'Cooldown finished.'
                        }
                    }
                })
            }
        }
        tick()
        const id = setInterval(tick, 1000)
        return () => clearInterval(id)
    }, [state?.mcState?.status, state?.mcState?.cooldownUntil])

    const resetPrivateState = () => {
        authEpochRef.current += 1
        for (const k of Object.keys(reqSeqRef.current)) {
            reqSeqRef.current[k] = (reqSeqRef.current[k] || 0) + 1
        }
        setState(null)
        setMessages([])
        setSyncLogs([])
        setRiwayatData(null)
        setJobsData(null)
        setQuestsData(null)
        setRankData(null)
        setArbData(null)
    }

    const handleAuthSuccess = (loggedInUser) => {
        resetPrivateState()
        setUser(loggedInUser)
        userRef.current = loggedInUser
        setCacheScope(loggedInUser?.id || 'guest')
        showToast(`Masuk sebagai ${loggedInUser.webUsername}`, 'success')
        if (loggedInUser.status !== 'active') {
            setActiveView('account')
        }
    }

    const handleLogout = async () => {
        const prevId = user?.id
        try {
            await postJson('/api/auth/logout')
        } catch (_) {}
        if (prevId) clearPrivateCache(prevId)
        clearPrivateCache()
        resetPrivateState()
        setUser(null)
        userRef.current = null
        setCacheScope('guest')
        setActiveView('shop')
        showToast('Berhasil keluar', 'info')
    }

    const handleConnect = async () => {
        setConnecting(true)
        try {
            await postJson('/api/connect')
            showToast('Menghubungkan ke Minecraft...', 'info')
        } catch (err) {
            showToast(err.message || 'Gagal menghubungkan', 'error')
        } finally {
            setConnecting(false)
        }
    }

    const handleDisconnect = async () => {
        try {
            await postJson('/api/disconnect')
            showToast('Koneksi diputuskan', 'info')
        } catch (err) {
            showToast(err.message || 'Gagal memutuskan koneksi', 'error')
        }
    }

    const handleRefreshBalance = async () => {
        try {
            await postJson('/api/balance/refresh')
            showToast('Saldo diperbarui', 'info')
        } catch (err) {
            showToast(err.message || 'Gagal menyegarkan saldo', 'error')
        }
    }

    const handleSendChat = async (message) => {
        try {
            await postJson('/api/chat', { message })
            return true
        } catch (err) {
            showToast(err.message || 'Gagal mengirim pesan', 'error')
            return false
        }
    }

    const handleSync = async (kind, body = undefined) => {
        try {
            const res = await postJson(`/api/sync/${kind}`, body)
            const kindResult = res?.results?.[kind]
            if (kindResult?.status === 'rejected-shrink') {
                showToast(kindResult.message || `Sinkron ${kind} ditolak (jumlah item turun drastis)`, 'error')
                return
            }
            if (kindResult?.status === 'not-modified') {
                showToast(`Data ${kind} sudah terbaru`, 'info')
                return
            }
            if (kindResult?.status === 'updated') {
                showToast(`${kind} diperbarui${kindResult.count != null ? ` (${kindResult.count})` : ''}`, 'success')
                void loadDataset(kind)
                return
            }
            if (res?.source === 'bridge' && kind === 'riwayat') {
                showToast(`Riwayat diperbarui${res.count != null ? ` (${res.count})` : ''}`, 'success')
                void loadDataset('riwayat')
                return
            }
            showToast(`Memulai sinkron ${kind}`, 'info')
        } catch (err) {
            showToast(err.message || 'Sinkron ditolak', 'error')
        }
    }

    const handlePersonalSync = async (kind, body = undefined) => {
        const nextBody = (kind === 'jobs' || kind === 'quests')
            ? { includePublic: false, ...(body || {}) }
            : body
        return handleSync(kind, nextBody)
    }

    const handleToggleRankOptions = async (opts) => {
        const prevOpts = arbOptsRef.current
        const toggleSeq = ++rankToggleSeqRef.current
        const [rankStatus, arbStatus] = await Promise.all([
            loadDataset('rank', opts),
            loadDataset('arbitrage', opts)
        ])
        if (rankToggleSeqRef.current !== toggleSeq) return
        const good = (s) => s === 'ok' || s === 'offline'
        if (good(rankStatus) && good(arbStatus)) {
            arbOptsRef.current = opts
            setArbOpts(opts)
            saveViewState('app', {
                activeView,
                includeJobs: opts.includeJobs,
                activeOnly: opts.activeOnly
            })
        } else if (rankStatus === 'denied' || arbStatus === 'denied') {
            showToast('Sesi berakhir atau akses ditolak', 'error')
        } else if (rankStatus === 'error' || arbStatus === 'error') {
            if (good(rankStatus)) void loadDataset('rank', prevOpts)
            if (good(arbStatus)) void loadDataset('arbitrage', prevOpts)
            showToast('Cache offline tidak tersedia untuk filter ini', 'error')
        }
    }

    const isBridgeMode = state?.dataSource === 'bridge'
    const bridgeReady = isBridgeMode && Boolean(state?.bridgeOnline)
    const canSync = (state?.mcState?.status === 'online') || bridgeReady

    const personalSyncProps = isActive ? {
        isOnline: state?.mcState?.status === 'online',
        canSync,
        bridgeReady,
        dataSource: state?.dataSource || 'auto',
        syncRunning: Boolean(state?.syncRunning),
        syncKind: state?.syncKind ?? null,
        backendOffline,
        onSync: handlePersonalSync
    } : null

    const adminSyncProps = isAdmin ? {
        isOnline: state?.mcState?.status === 'online',
        canSync,
        bridgeReady,
        dataSource: state?.dataSource || 'auto',
        syncRunning: Boolean(state?.syncRunning),
        syncKind: state?.syncKind ?? null,
        backendOffline,
        onSync: handleSync
    } : null

    const hasInspector = inspectorOpen && !['chat', 'sync', 'account', 'admin'].includes(activeView)
    const effWidths = computePaneWidths({
        viewportW,
        sidebarW,
        sidebarCollapsed,
        inspectorW,
        hasInspector
    })

    const inspectorPane = {
        width: effWidths.inspectorW,
        rawWidth: inspectorW,
        onResize: handleInspectorResize,
        onOpenChange: setInspectorOpen
    }

    return (
        <div
            data-density={density}
            className="h-dvh w-screen flex flex-col bg-[var(--ui-bg)] text-[var(--ui-text)] overflow-hidden"
        >
            <TopBar
                state={state}
                user={user}
                cooldownLeft={cooldownLeft}
                backendOffline={backendOffline}
                density={density}
                onDensityChange={handleDensityChange}
                theme={theme}
                onThemeChange={handleThemeChange}
                onConnect={handleConnect}
                onDisconnect={handleDisconnect}
                onRefreshBalance={handleRefreshBalance}
                onOpenAuth={() => setAuthModalOpen(true)}
                onOpenAccount={() => handleChangeView('account')}
                onLogout={handleLogout}
                connecting={connecting}
            />

            {backendOffline && (
                <div className="shrink-0 px-3 py-2 bg-[var(--ui-yellow)]/10 border-b border-[var(--ui-yellow)]/30 text-[var(--ui-yellow)] text-xs flex items-center justify-between gap-2">
                    <span>Cache offline: backend tidak terjangkau</span>
                    <Button
                        variant="warning"
                        size="bar"
                        className="shrink-0"
                        onClick={() => void loadAllInitial()}
                    >
                        Coba Lagi
                    </Button>
                </div>
            )}

            <div className="flex flex-1 min-h-0 overflow-hidden pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0">
                <Sidebar
                    active={activeView}
                    onChange={handleChangeView}
                    user={user}
                    state={state}
                    counts={state?.counts}
                    syncRunning={Boolean(state?.syncRunning)}
                    width={effWidths.sidebarW}
                    collapsed={sidebarCollapsed}
                    onToggleCollapse={handleToggleSidebar}
                    theme={theme}
                    onThemeChange={handleThemeChange}
                    density={density}
                    onDensityChange={handleDensityChange}
                    cooldownLeft={cooldownLeft}
                    backendOffline={backendOffline}
                    connecting={connecting}
                    onConnect={handleConnect}
                    onDisconnect={handleDisconnect}
                    onRefreshBalance={handleRefreshBalance}
                    onOpenAuth={() => setAuthModalOpen(true)}
                    onLogout={handleLogout}
                />

                {!sidebarCollapsed && (
                    <SplitHandle
                        value={effWidths.sidebarW}
                        min={UI_LIMITS.sidebarMin}
                        max={UI_LIMITS.sidebarMax}
                        defaultValue={UI_DEFAULTS.sidebarW}
                        direction={1}
                        label="Ubah lebar navigasi"
                        onChange={handleSidebarResize}
                    />
                )}

                <main className="flex flex-1 min-w-0 min-h-0 overflow-hidden bg-[var(--ui-bg)]">
                    <Suspense
                        fallback={
                            <div
                                role="status"
                                aria-label="Memuat tampilan"
                                className="flex-1 flex flex-col min-w-0 min-h-0 bg-[var(--ui-bg)]"
                            >
                                <div
                                    className="shrink-0 px-3 bg-[var(--ui-surface)] border-b border-[var(--ui-border)] flex items-center gap-2"
                                    style={{ height: 'var(--ui-subbar-h)', minHeight: 'var(--ui-subbar-h)' }}
                                >
                                    <div className="h-7 w-44 rounded-lg bg-[var(--ui-hover)]" />
                                    <div className="h-7 w-16 rounded-lg bg-[var(--ui-hover)] ml-auto" />
                                </div>
                                <div className="p-3 sm:p-4 space-y-2.5 max-w-4xl">
                                    <div className="h-12 rounded-xl bg-[var(--ui-surface)] border border-[var(--ui-border)]" />
                                    <div className="h-12 rounded-xl bg-[var(--ui-surface)] border border-[var(--ui-border)]" />
                                    <div className="h-12 rounded-xl bg-[var(--ui-surface)] border border-[var(--ui-border)]" />
                                </div>
                            </div>
                        }
                    >
                    {activeView === 'shop' && <ShopView data={shopData} inspectorPane={inspectorPane} syncProps={adminSyncProps} user={user} onToast={showToast} shopCheckedAt={state?.syncedAt?.shopChecked || null} />}
                    {activeView === 'jobs' && <JobsView data={jobsData} inspectorPane={inspectorPane} syncProps={personalSyncProps} isGuest={isGuest} />}
                    {activeView === 'rank' && (
                        <RankArbView
                            rankData={rankData}
                            arbData={arbData}
                            options={isGuest ? { ...arbOpts, activeOnly: false } : arbOpts}
                            onToggleOptions={handleToggleRankOptions}
                            inspectorPane={inspectorPane}
                            syncProps={personalSyncProps}
                            isGuest={isGuest}
                        />
                    )}
                    {activeView === 'riwayat' && isActive && <RiwayatView data={riwayatData} inspectorPane={inspectorPane} syncProps={personalSyncProps} />}
                    {activeView === 'quests' && <QuestsView data={questsData} inspectorPane={inspectorPane} syncProps={personalSyncProps} isGuest={isGuest} />}
                    {activeView === 'leaderboard' && <LeaderboardView data={leaderboardData} jobsData={jobsData} inspectorPane={inspectorPane} syncProps={adminSyncProps} />}
                    {activeView === 'chat' && isActive && (
                        <ChatView
                            messages={messages}
                            mcState={state?.mcState}
                            syncRunning={Boolean(state?.syncRunning)}
                            backendOffline={backendOffline}
                            onSend={handleSendChat}
                        />
                    )}
                    {activeView === 'sync' && isActive && (
                        <SyncView
                            logs={syncLogs}
                            driftWarnings={isAdmin ? (state?.driftWarnings || []) : []}
                            mcState={state?.mcState}
                            bridgeReady={bridgeReady}
                            dataSource={state?.dataSource || 'auto'}
                            syncRunning={Boolean(state?.syncRunning)}
                            syncKind={state?.syncKind}
                            backendOffline={backendOffline}
                            onSync={handlePersonalSync}
                            onPublicSync={handleSync}
                            isAdmin={isAdmin}
                        />
                    )}
                    {activeView === 'account' && user && (
                        <AccountView
                            user={user}
                            microsoftAuthEnabled={Boolean(state?.microsoftAuthEnabled)}
                            dataSource={state?.dataSource || 'auto'}
                            bridgeOnline={Boolean(state?.bridgeOnline)}
                            onUserUpdated={(next) => {
                                setUser(next)
                                userRef.current = next
                            }}
                            onDeleted={() => {
                                clearPrivateCache(user?.id)
                                clearPrivateCache()
                                resetPrivateState()
                                setUser(null)
                                userRef.current = null
                                setCacheScope('guest')
                                setActiveView('shop')
                            }}
                            onToast={showToast}
                        />
                    )}
                    {activeView === 'admin' && isAdmin && <AdminView onToast={showToast} refreshTick={adminRefreshTick} />}
                    </Suspense>
                </main>
            </div>

            <AuthModal
                open={authModalOpen}
                onClose={() => setAuthModalOpen(false)}
                onAuthSuccess={handleAuthSuccess}
                registrationEnabled={state?.registrationEnabled !== false}
            />

            {(() => {
                const msa = isActive ? state?.mcState?.msaCode : null
                if (!msa?.userCode) return null
                const safeUri = typeof msa.verificationUri === 'string' && msa.verificationUri.startsWith('https://')
                    ? msa.verificationUri
                    : 'https://www.microsoft.com/link'
                const minsLeft = msa.expiresAt ? Math.max(1, Math.ceil((msa.expiresAt - Date.now()) / 60000)) : null
                return (
                    <Sheet
                        open
                        onClose={handleDisconnect}
                        variant="modal"
                        maxWidthClass="sm:max-w-sm"
                        title="Verifikasi Login Microsoft"
                        ariaLabel="Kode verifikasi Microsoft"
                    >
                        <div className="p-4 space-y-4 text-xs">
                            <p className="text-[var(--ui-muted)] leading-relaxed">
                                Buka halaman Microsoft lalu masukkan kode di bawah untuk menghubungkan bot Minecraft Java kamu.
                            </p>
                            <div className="p-3.5 rounded-xl bg-[var(--ui-bg)] border border-[var(--ui-border)] text-center space-y-1">
                                <div className="text-[11px] text-[var(--ui-muted)]">Kode Verifikasi</div>
                                <div className="num text-2xl font-semibold tracking-wider text-[var(--ui-accent)] select-all">
                                    {msa.userCode}
                                </div>
                                {minsLeft != null && (
                                    <div className="text-[11px] text-[var(--ui-muted)]">
                                        Berlaku sekitar {minsLeft} menit
                                    </div>
                                )}
                            </div>
                            <div className="flex items-center gap-2">
                                <Button
                                    variant="secondary"
                                    size="md"
                                    className="flex-1"
                                    onClick={() => {
                                        navigator.clipboard?.writeText(msa.userCode)
                                            .then(() => showToast('Kode disalin', 'success'))
                                            .catch(() => showToast('Gagal menyalin kode', 'error'))
                                    }}
                                >
                                    <Copy size={14} strokeWidth={1.6} aria-hidden="true" />
                                    <span>Salin Kode</span>
                                </Button>
                                <a
                                    href={safeUri}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex-1 h-11 sm:h-9 rounded-lg bg-[var(--ui-accent)] text-[var(--ui-on-accent)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:brightness-105 transition"
                                >
                                    <ExternalLink size={14} strokeWidth={1.7} aria-hidden="true" />
                                    <span>Buka Link</span>
                                </a>
                            </div>
                            <Button
                                variant="secondary"
                                size="md"
                                fullWidth
                                className="text-[var(--ui-muted)] hover:text-[var(--ui-text)]"
                                onClick={handleDisconnect}
                            >
                                Batal
                            </Button>
                        </div>
                    </Sheet>
                )
            })()}

            <Toast toast={toast} onDismiss={() => setToast(null)} />
        </div>
    )
}
