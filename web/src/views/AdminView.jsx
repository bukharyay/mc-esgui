import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown, Clock, Play, Power, PowerOff, RefreshCw, Settings, Shield, Trash2, Users } from 'lucide-react'
import { deleteJson, fetchJson, patchJson, postJson } from '../api.js'
import { MAX_PASSWORD_LEN, MIN_PASSWORD_LEN, validatePasswordInput } from '../authValidation.js'
import { ItemIcon } from '../components/ItemIcon.jsx'
import { Button, EmptyState, HelperTip, Input, PasswordInput, Sheet, StatusBadge, Surface } from '../components/ui/index.js'

const STATUS_LABEL = {
    active: 'Aktif',
    pending: 'Menunggu',
    suspended: 'Ditangguhkan',
    rejected: 'Ditolak'
}

const AUTO_SYNC_KINDS = ['shop', 'jobs', 'quests', 'leaderboard']
const CRON_PRESETS = [
    { label: '30m', expr: '*/30 * * * *' },
    { label: '1j', expr: '0 * * * *' },
    { label: '6j', expr: '0 */6 * * *' },
    { label: '12j', expr: '0 */12 * * *' },
    { label: 'Harian 04:00', expr: '0 4 * * *' }
]

function formatScheduleTime(iso) {
    if (!iso) return '-'
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return '-'
    return d.toLocaleString('en-GB', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    })
}

function statusTone(status) {
    if (status === 'active') return 'success'
    if (status === 'pending') return 'warning'
    return 'danger'
}

function autoSyncTone(result, running) {
    if (running) return 'accent'
    if (result === 'ok') return 'success'
    if (result === 'partial' || String(result || '').startsWith('skipped')) return 'warning'
    if (result === 'error') return 'danger'
    return 'neutral'
}

const STATUS_FILTERS = ['all', 'pending', 'active', 'suspended', 'rejected']

export function AdminView({ onToast, refreshTick = 0 }) {
    const [tab, setTab] = useState('users')
    const [statusFilter, setStatusFilter] = useState('all')
    const [overview, setOverview] = useState(null)
    const [loading, setLoading] = useState(true)
    const [loadError, setLoadError] = useState('')
    const [resetPwUser, setResetPwUser] = useState(null)
    const [resetPwVal, setResetPwVal] = useState('')
    const [resetPwErr, setResetPwErr] = useState('')
    const [forceShopOpen, setForceShopOpen] = useState(false)
    const [deleteUserTarget, setDeleteUserTarget] = useState(null)
    const [syncingBridgeKind, setSyncingBridgeKind] = useState('')
    const [maxBotsDraft, setMaxBotsDraft] = useState(3)
    const [cronDraft, setCronDraft] = useState('0 */6 * * *')
    const [guestMsg, setGuestMsg] = useState('')
    const [guestSending, setGuestSending] = useState(false)
    const maxBotsDirtyRef = useRef(false)
    const cronDirtyRef = useRef(false)
    const pollIdRef = useRef(null)
    const authExpiredRef = useRef(false)
    const tabRefs = useRef([])
    const resetErrId = useId()

    const loadOverview = useCallback(async () => {
        try {
            const data = await fetchJson('/api/admin/overview')
            setOverview(data)
            setLoadError('')
            if (!maxBotsDirtyRef.current && data?.settings?.maxConcurrentBots != null) {
                setMaxBotsDraft(data.settings.maxConcurrentBots)
            }
            if (!cronDirtyRef.current && data?.settings?.autoSync?.cron) {
                setCronDraft(data.settings.autoSync.cron)
            }
        } catch (err) {
            if (err?.status === 401 || err?.status === 403) {
                if (pollIdRef.current) {
                    clearInterval(pollIdRef.current)
                    pollIdRef.current = null
                }
                if (!authExpiredRef.current) {
                    authExpiredRef.current = true
                    setLoadError('Sesi admin berakhir. Silakan masuk kembali.')
                    onToast?.('Sesi admin berakhir. Silakan masuk kembali.', 'error')
                }
                return
            }
            const msg = err.message || 'Gagal memuat data admin'
            setLoadError(msg)
            onToast?.(msg, 'error')
        } finally {
            setLoading(false)
        }
    }, [onToast])

    useEffect(() => {
        authExpiredRef.current = false
        void loadOverview()
        pollIdRef.current = setInterval(() => { void loadOverview() }, 4000)
        return () => {
            if (pollIdRef.current) {
                clearInterval(pollIdRef.current)
                pollIdRef.current = null
            }
        }
    }, [loadOverview])

    useEffect(() => {
        if (refreshTick > 0) {
            void loadOverview()
        }
    }, [refreshTick, loadOverview])

    const handleUserStatus = async (userId, status) => {
        try {
            await postJson(`/api/admin/users/${userId}/status`, { status })
            onToast?.(`Status pengguna diubah ke ${STATUS_LABEL[status] || status}`, 'success')
            void loadOverview()
        } catch (err) {
            onToast?.(err.message || 'Status update failed', 'error')
        }
    }

    const handleResetPassword = async (ev) => {
        ev.preventDefault()
        if (!resetPwUser) return
        const err = validatePasswordInput(resetPwVal, { requiredOnly: false })
        if (err) {
            setResetPwErr(err)
            return
        }
        setResetPwErr('')
        try {
            await postJson(`/api/admin/users/${resetPwUser.id}/reset-password`, { newPassword: resetPwVal })
            onToast?.(`Kata sandi direset untuk ${resetPwUser.webUsername}`, 'success')
            setResetPwUser(null)
            setResetPwVal('')
        } catch (err2) {
            onToast?.(err2.message || 'Reset gagal', 'error')
        }
    }

    const handleConfirmDeleteUser = async () => {
        const user = deleteUserTarget
        if (!user) return
        setDeleteUserTarget(null)
        try {
            await deleteJson(`/api/admin/users/${user.id}`)
            onToast?.(`Pengguna ${user.webUsername} dihapus.`, 'info')
            void loadOverview()
        } catch (err) {
            onToast?.(err.message || 'Gagal menghapus pengguna', 'error')
        }
    }

    const handleSettingPatch = async (patch) => {
        try {
            const res = await patchJson('/api/admin/settings', patch)
            setOverview((prev) => prev ? {
                ...prev,
                settings: res.settings,
                ...(res.autoSync ? { autoSync: res.autoSync } : {})
            } : prev)
            if (patch.maxConcurrentBots !== undefined) {
                maxBotsDirtyRef.current = false
                setMaxBotsDraft(res.settings.maxConcurrentBots)
            }
            if (patch.autoSync?.cron !== undefined && res.settings?.autoSync?.cron) {
                cronDirtyRef.current = false
                setCronDraft(res.settings.autoSync.cron)
            }
            onToast?.('Settings saved', 'success')
        } catch (err) {
            onToast?.(err.message || 'Failed to save settings', 'error')
        }
    }

    const handleAutoSyncToggleKind = (kind) => {
        const cur = overview?.settings?.autoSync || { enabled: false, cron: '0 */6 * * *', kinds: [...AUTO_SYNC_KINDS] }
        const has = (cur.kinds || []).includes(kind)
        const nextKinds = has
            ? cur.kinds.filter((k) => k !== kind)
            : AUTO_SYNC_KINDS.filter((k) => k === kind || (cur.kinds || []).includes(k))
        if (cur.enabled && nextKinds.length === 0) {
            onToast?.('Keep at least one dataset selected while auto-sync is enabled', 'error')
            return
        }
        void handleSettingPatch({ autoSync: { kinds: nextKinds } })
    }

    const handleGuestAction = async (path, body) => {
        try {
            await postJson(path, body)
            onToast?.('Guest bot action sent', 'info')
            void loadOverview()
        } catch (err) {
            onToast?.(err.message || 'Guest bot action failed', 'error')
        }
    }

    const handleGuestSendChat = async (rawMsg) => {
        const msg = String(rawMsg ?? guestMsg).trim()
        if (!msg) return
        setGuestSending(true)
        try {
            await postJson('/api/admin/guest/chat', { message: msg })
            if (rawMsg === undefined) setGuestMsg('')
            onToast?.(`Sent "${msg}" as ${guest.username || 'mc-esgui'}`, 'info')
            void loadOverview()
        } catch (err) {
            onToast?.(err.message || 'Failed to send guest command', 'error')
        } finally {
            setGuestSending(false)
        }
    }

    const handleBridgeSync = async ({ kinds, force = false } = {}) => {
        const busyTag = force ? 'force-shop' : (Array.isArray(kinds) && kinds.length === 1 ? kinds[0] : 'all')
        setSyncingBridgeKind(busyTag)
        try {
            const res = await postJson('/api/sync/bridge', { kinds, ...(force ? { force: true } : {}) })
            const parts = Object.entries(res?.results || {}).map(([k, v]) => `${k}: ${v?.status || 'ok'}${v?.count != null ? ` (${v.count})` : ''}`)
            const hasReject = Object.values(res?.results || {}).some((v) => v?.status === 'rejected-shrink')
            onToast?.(parts.length > 0 ? parts.join(', ') : 'Sinkron Transaksi Otomatis selesai', hasReject ? 'error' : 'success')
            void loadOverview()
        } catch (err) {
            onToast?.(err.message || 'Sinkron Transaksi Otomatis gagal', 'error')
        } finally {
            setSyncingBridgeKind('')
        }
    }

    const handleConfirmForceSyncShop = async () => {
        setForceShopOpen(false)
        await handleBridgeSync({ kinds: ['shop'], force: true })
    }

    const users = overview?.users || []
    const filteredUsers = statusFilter === 'all' ? users : users.filter((u) => u.status === statusFilter)
    const guest = overview?.guest || {}
    const guestOnline = guest.state?.status === 'online'
    const bridge = overview?.bridge || null
    const isBridgePrimary = Boolean(bridge?.enabled && bridge?.dataSource === 'bridge')
    const bridgeReady = isBridgePrimary && Boolean(bridge?.online)
    const canAdminSync = guestOnline || bridgeReady
    const tabs = [
        { id: 'users', label: 'Pengguna', icon: Users },
        { id: 'guest', label: bridge?.enabled ? 'Server' : 'Bot Tamu', icon: Shield },
        { id: 'settings', label: 'Pengaturan', icon: Settings },
        { id: 'drift', label: 'Perubahan', icon: AlertTriangle }
    ]
    const activeCaps = bridge?.capabilities && typeof bridge.capabilities === 'object'
        ? Object.entries(bridge.capabilities).filter(([, enabled]) => Boolean(enabled)).map(([name]) => name)
        : []
    const driftWarnings = overview?.driftWarnings || []
    const settings = overview?.settings || {
        registrationEnabled: true,
        maxConcurrentBots: 3,
        guestAutoConnect: false,
        autoSync: { enabled: false, cron: '0 */6 * * *', kinds: [...AUTO_SYNC_KINDS] }
    }
    const autoSyncCfg = settings.autoSync || { enabled: false, cron: '0 */6 * * *', kinds: [...AUTO_SYNC_KINDS] }
    const autoSyncStatus = overview?.autoSync || {}

    const statusCounts = users.reduce((acc, u) => {
        acc[u.status] = (acc[u.status] || 0) + 1
        return acc
    }, {})

    const handleTabKeyDown = (ev, idx) => {
        if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return
        ev.preventDefault()
        const delta = ev.key === 'ArrowRight' ? 1 : -1
        const nextIdx = (idx + delta + tabs.length) % tabs.length
        const nextTab = tabs[nextIdx]
        if (nextTab) {
            setTab(nextTab.id)
            tabRefs.current[nextIdx]?.focus?.()
        }
    }

    const renderUserActions = (u) => (
        <div className="flex flex-wrap md:justify-end gap-1.5">
            {u.status !== 'active' && (
                <Button variant="success" size="sm" onClick={() => void handleUserStatus(u.id, 'active')}>Setujui</Button>
            )}
            {u.status === 'pending' && (
                <Button variant="danger" size="sm" onClick={() => void handleUserStatus(u.id, 'rejected')}>Tolak</Button>
            )}
            {u.status === 'active' && u.role !== 'admin' && (
                <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleUserStatus(u.id, 'suspended')}
                    className="border-[var(--ui-yellow)]/35 text-[var(--ui-yellow)] hover:bg-[var(--ui-yellow)]/10"
                >
                    Tangguhkan
                </Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => { setResetPwUser(u); setResetPwVal(''); setResetPwErr('') }} className="text-[var(--ui-muted)] hover:text-[var(--ui-text)]">Reset Sandi</Button>
            {u.role !== 'admin' && (
                <Button variant="danger" size="sm" iconOnly aria-label={`Hapus pengguna ${u.webUsername}`} onClick={() => setDeleteUserTarget(u)} title="Hapus pengguna">
                    <Trash2 size={14} strokeWidth={1.6} aria-hidden="true" />
                </Button>
            )}
        </div>
    )

    const guestBotContent = (flat = false) => {
        const Wrap = flat ? 'div' : Surface
        const wrapProps = flat ? { className: 'space-y-3' } : { className: 'space-y-3' }
        const logWrapProps = flat
            ? { className: 'border-t border-[var(--ui-border)] pt-3 space-y-2' }
            : { padded: false, className: 'overflow-hidden' }
        return (
            <div className="space-y-3">
                <Wrap {...wrapProps}>
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm text-[var(--ui-text)]">Bot Tamu: {guest.username || 'mc-esgui'}</span>
                        <StatusBadge tone={guestOnline ? 'success' : 'neutral'} dot numeric>
                            {guestOnline ? 'Online' : (guest.state?.status || 'offline')}
                        </StatusBadge>
                        <div className="ml-auto flex items-center gap-1.5">
                            {guestOnline ? (
                                <Button variant="danger" size="sm" onClick={() => void handleGuestAction('/api/admin/guest/disconnect')}>
                                    <PowerOff size={13} strokeWidth={1.6} aria-hidden="true" />
                                    <span>Putuskan</span>
                                </Button>
                            ) : (
                                <Button variant="success" size="sm" onClick={() => void handleGuestAction('/api/admin/guest/connect')}>
                                    <Power size={13} strokeWidth={1.6} aria-hidden="true" />
                                    <span>Hubungkan</span>
                                </Button>
                            )}
                        </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] num">
                        <div className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70">
                            <div className="text-[var(--ui-muted)] font-sans">Posisi Saat Ini</div>
                            <div className="text-[var(--ui-text)] mt-0.5">
                                {guest.position ? `${guest.position.x}, ${guest.position.y}, ${guest.position.z}` : '-'}
                            </div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70">
                            <div className="text-[var(--ui-muted)] font-sans">Posisi Target</div>
                            <div className="text-[var(--ui-text)] mt-0.5">
                                {guest.position?.target ? `${guest.position.target.x}, ${guest.position.target.y}, ${guest.position.target.z}` : 'Belum diatur'}
                            </div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70">
                            <div className="text-[var(--ui-muted)] font-sans">Jarak</div>
                            <div className={`mt-0.5 ${guest.position?.distance != null && guest.position.distance > 10 ? 'text-[var(--ui-yellow)]' : 'text-[var(--ui-green)]'}`}>
                                {guest.position?.distance != null ? `${guest.position.distance} blok` : '-'}
                            </div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70">
                            <div className="text-[var(--ui-muted)] font-sans">TPS Server</div>
                            <div className={`mt-0.5 ${
                                guest.tps == null
                                    ? 'text-[var(--ui-muted)]'
                                    : guest.tps >= 18
                                        ? 'text-[var(--ui-green)]'
                                        : guest.tps >= 15
                                            ? 'text-[var(--ui-yellow)]'
                                            : 'text-[var(--ui-red)]'
                            }`}>
                                {guest.tps != null ? `${guest.tps.toFixed(1)} / 20` : '-'}
                            </div>
                        </div>
                    </div>

                    {!isBridgePrimary && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                            {AUTO_SYNC_KINDS.map((kind) => (
                                <Button
                                    key={kind}
                                    variant="secondary"
                                    size="sm"
                                    disabled={!canAdminSync || guest.syncRunning}
                                    onClick={() => void handleGuestAction(`/api/admin/guest/sync/${kind}`)}
                                    className="capitalize"
                                >
                                    {guest.syncRunning && guest.syncKind === kind ? `Menyinkron ${kind}...` : `Sinkron ${kind}`}
                                </Button>
                            ))}
                        </div>
                    )}

                    {!isBridgePrimary && (
                        <div className="border-t border-[var(--ui-border)] pt-2.5 text-[11px]">
                            <div className="text-[var(--ui-muted)] mb-1.5">
                                Pemain Online ({(guest.onlinePlayerList || []).length || (guest.onlinePlayers ?? 0)})
                            </div>
                            {(guest.onlinePlayerList || []).length === 0 ? (
                                <div className="text-[var(--ui-muted)]">{guestOnline ? 'Belum ada daftar pemain.' : 'Bot tamu sedang offline.'}</div>
                            ) : (
                                <div className="flex flex-wrap gap-1.5">
                                    {guest.onlinePlayerList.map((raw, idx) => {
                                        const p = typeof raw === 'string' ? { name: raw, ping: null } : raw
                                        const pName = p?.name || String(raw || '')
                                        return (
                                            <span
                                                key={`${pName}-${idx}`}
                                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--ui-bg)]/70 num text-[var(--ui-text)]"
                                            >
                                                <span>{pName}</span>
                                                <span className="text-[11px] text-[var(--ui-muted)]">{p?.ping != null ? `${p.ping}ms` : '-'}</span>
                                            </span>
                                        )
                                    })}
                                </div>
                            )}
                        </div>
                    )}

                    <div className="border-t border-[var(--ui-border)] pt-2.5 text-[11px]">
                        <div className="text-[var(--ui-muted)] mb-1.5">
                            Tas Bot ({(guest.inventory || []).length})
                        </div>
                        {!guestOnline ? (
                            <div className="text-[var(--ui-muted)]">Bot tamu sedang offline.</div>
                        ) : (guest.inventory || []).length === 0 ? (
                            <div className="text-[var(--ui-muted)]">Inventory kosong.</div>
                        ) : (
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                                {guest.inventory.map((it) => {
                                    const enchText = Array.isArray(it.enchants) && it.enchants.length > 0 ? it.enchants.join(', ') : ''
                                    return (
                                        <div
                                            key={`${it.slot}-${it.id}`}
                                            title={enchText ? `${it.displayName} x${it.count} (${enchText})` : `${it.displayName} x${it.count}`}
                                            className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-[var(--ui-bg)]/70 min-w-0"
                                        >
                                            <ItemIcon id={it.id} size={18} />
                                            <div className="min-w-0 flex-1">
                                                <div className="truncate text-[var(--ui-text)]">{it.displayName}</div>
                                                <div className="num text-[11px] text-[var(--ui-muted)] truncate">
                                                    x{it.count}{enchText ? `, ${enchText}` : ''}
                                                </div>
                                            </div>
                                        </div>
                                    )
                                })}
                            </div>
                        )}
                    </div>
                </Wrap>

                <Wrap {...logWrapProps}>
                    <div className={`${flat ? 'pb-1' : 'px-3.5 py-2 border-b border-[var(--ui-border)]'} flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ui-muted)]`}>
                        <span className="font-medium">Konsol Bot Tamu ({guest.username || 'mc-esgui'})</span>
                        <div className="flex flex-wrap gap-1.5">
                            {Array.from(new Set([guest.returnCmd, '/tpaccept'].filter(Boolean))).map((cmd) => (
                                <button
                                    key={cmd}
                                    type="button"
                                    disabled={!guestOnline || guestSending}
                                    onClick={() => void handleGuestSendChat(cmd)}
                                    className="h-8 md:h-6 px-2.5 rounded-md border border-[var(--ui-border)] bg-[var(--ui-bg)] text-[11px] num text-[var(--ui-muted)] hover:text-[var(--ui-accent)] disabled:opacity-50"
                                >
                                    {cmd}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className={`max-h-56 overflow-y-auto p-3 font-mono text-[11px] space-y-0.5 text-[var(--ui-text)] bg-[var(--ui-bg)]/50 ${flat ? 'rounded-lg' : ''}`}>
                        {(guest.chatLog || []).length === 0 ? (
                            <div className="text-[var(--ui-muted)] font-sans">Belum ada pesan chat bot tamu.</div>
                        ) : guest.chatLog.map((entry, i) => (
                            <div
                                key={i}
                                className={entry.kind === 'self' ? 'text-[var(--ui-accent)]' : 'text-[var(--ui-text)]'}
                            >
                                {entry.text}
                            </div>
                        ))}
                    </div>
                    <form
                        onSubmit={(e) => {
                            e.preventDefault()
                            void handleGuestSendChat()
                        }}
                        className={`${flat ? 'pt-2' : 'p-2 border-t border-[var(--ui-border)]'} flex items-center gap-2`}
                    >
                        <Input
                            type="text"
                            inputSize="sm"
                            value={guestMsg}
                            onChange={(e) => setGuestMsg(e.target.value)}
                            disabled={!guestOnline || guestSending}
                            placeholder={guestOnline ? 'Ketik perintah atau chat (mis. /tpaccept)...' : 'Hubungkan bot tamu dulu'}
                            aria-label="Kirim perintah atau chat bot tamu"
                            className="flex-1 min-w-0 font-mono"
                        />
                        <Button
                            type="submit"
                            variant="primary"
                            size="sm"
                            disabled={!guestOnline || guestSending || !guestMsg.trim()}
                        >
                            {guestSending ? 'Mengirim...' : 'Kirim'}
                        </Button>
                    </form>
                </Wrap>

                <Wrap {...logWrapProps}>
                    <div className={`${flat ? 'pb-1' : 'px-3.5 py-2 border-b border-[var(--ui-border)]'} text-[11px] font-medium text-[var(--ui-muted)]`}>Log Sinkronisasi Bot Tamu</div>
                    <div className={`max-h-60 overflow-y-auto p-3 font-mono text-[11px] space-y-0.5 text-[var(--ui-text)] ${flat ? 'rounded-lg bg-[var(--ui-bg)]/50' : ''}`}>
                        {(guest.syncLogs || []).length === 0 ? (
                            <div className="text-[var(--ui-muted)] font-sans">Belum ada log sinkronisasi bot tamu.</div>
                        ) : guest.syncLogs.map((line, i) => <div key={i}>{line}</div>)}
                    </div>
                </Wrap>
            </div>
        )
    }

    return (
        <div className="flex flex-col flex-1 min-h-0 overflow-hidden bg-[var(--ui-bg)]">
            <div
                className="shrink-0 px-3 bg-[var(--ui-surface)] border-b border-[var(--ui-border)] flex flex-nowrap items-center gap-1.5 overflow-x-auto"
                style={{ minHeight: 'var(--ui-subbar-h)' }}
            >
                <div role="tablist" aria-label="Menu panel admin" className="flex flex-nowrap items-center gap-1.5 py-1">
                    {tabs.map((t, idx) => {
                        const Icon = t.icon
                        const active = tab === t.id
                        return (
                            <button
                                key={t.id}
                                ref={(el) => { tabRefs.current[idx] = el }}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                tabIndex={active ? 0 : -1}
                                onClick={() => setTab(t.id)}
                                onKeyDown={(ev) => handleTabKeyDown(ev, idx)}
                                className={`inline-flex items-center gap-1.5 h-10 md:h-7 px-3 md:px-2.5 rounded-lg border text-xs font-medium shrink-0 transition-colors ${
                                    active
                                        ? 'bg-[var(--ui-hover)] text-[var(--ui-accent)] border-[var(--ui-accent)]/35'
                                        : 'bg-[var(--ui-bg)] text-[var(--ui-muted)] border-[var(--ui-border)] hover:text-[var(--ui-text)]'
                                }`}
                            >
                                <Icon size={13} strokeWidth={1.6} aria-hidden="true" />
                                <span>{t.label}</span>
                                {t.id === 'users' && (statusCounts.pending || 0) > 0 && (
                                    <span className="num text-[11px] text-[var(--ui-yellow)]">({statusCounts.pending})</span>
                                )}
                                {t.id === 'drift' && driftWarnings.length > 0 && (
                                    <span className="num text-[11px] text-[var(--ui-yellow)]">({driftWarnings.length})</span>
                                )}
                            </button>
                        )
                    })}
                </div>
                <div className="ml-auto flex items-center gap-2 text-[11px] num text-[var(--ui-muted)] shrink-0 whitespace-nowrap">
                    {isBridgePrimary ? (
                        <span>
                            {bridge?.online
                                ? (bridge?.tps != null ? `TPS ${bridge.tps.toFixed(1)}` : 'Online')
                                : 'Offline'}
                        </span>
                    ) : (
                        <span>Bot: {overview?.activeBots ?? 0}/{settings.maxConcurrentBots}</span>
                    )}
                    <Button
                        variant="secondary"
                        size="sm"
                        iconOnly
                        onClick={() => void loadOverview()}
                        aria-label="Muat ulang data admin"
                        className="text-[var(--ui-muted)] hover:text-[var(--ui-text)]"
                        title="Muat ulang"
                    >
                        <RefreshCw size={14} strokeWidth={1.6} aria-hidden="true" />
                    </Button>
                </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-3 text-xs">
                {loading && !overview ? (
                    <EmptyState kind="loading" title="Memuat panel admin..." />
                ) : !overview && loadError ? (
                    <Surface className="space-y-3 max-w-md">
                        <div role="alert" className="text-xs text-[var(--ui-red)]">{loadError}</div>
                        <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => { setLoading(true); void loadOverview() }}
                        >
                            Coba Lagi
                        </Button>
                    </Surface>
                ) : tab === 'users' ? (
                    <>
                        <div className="flex flex-wrap items-center gap-1.5">
                            {STATUS_FILTERS.map((s) => {
                                const cnt = s === 'all' ? users.length : (statusCounts[s] || 0)
                                return (
                                    <button
                                        key={s}
                                        type="button"
                                        aria-pressed={statusFilter === s}
                                        onClick={() => setStatusFilter(s)}
                                        className={`h-9 md:h-7 px-3 md:px-2.5 rounded-lg border text-xs font-medium transition-colors ${
                                            statusFilter === s
                                                ? 'bg-[var(--ui-hover)] text-[var(--ui-accent)] border-[var(--ui-accent)]/35'
                                                : 'bg-[var(--ui-bg)] text-[var(--ui-muted)] border-[var(--ui-border)] hover:text-[var(--ui-text)]'
                                        }`}
                                    >
                                        <span>{s === 'all' ? 'Semua' : STATUS_LABEL[s]}</span>
                                        <span className="num ml-1 opacity-75">({cnt})</span>
                                    </button>
                                )
                            })}
                        </div>

                        {resetPwUser && (
                            <Surface as="form" noValidate onSubmit={handleResetPassword} className="border-[var(--ui-accent)]/35 space-y-2">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-[var(--ui-muted)]">Reset sandi untuk <strong className="text-[var(--ui-text)]">{resetPwUser.webUsername}</strong>:</span>
                                    <div className="flex-1 min-w-[180px]">
                                        <PasswordInput
                                            required
                                            minLength={MIN_PASSWORD_LEN}
                                            maxLength={MAX_PASSWORD_LEN}
                                            autoComplete="new-password"
                                            value={resetPwVal}
                                            onChange={(e) => { setResetPwVal(e.target.value); if (resetPwErr) setResetPwErr('') }}
                                            placeholder="Sandi baru (min 8 karakter)"
                                            error={Boolean(resetPwErr)}
                                            describedBy={resetPwErr ? resetErrId : undefined}
                                            inputClassName="h-9 md:h-8"
                                            resetKey={resetPwUser.id}
                                        />
                                    </div>
                                    <Button type="submit" variant="primary" size="sm">Simpan</Button>
                                    <Button variant="secondary" size="sm" onClick={() => { setResetPwUser(null); setResetPwVal(''); setResetPwErr('') }} className="text-[var(--ui-muted)]">Batal</Button>
                                </div>
                                {resetPwErr && (
                                    <div id={resetErrId} role="alert" className="text-[11px] text-[var(--ui-red)]">{resetPwErr}</div>
                                )}
                            </Surface>
                        )}

                        <div className="md:hidden space-y-2">
                            {filteredUsers.length === 0 ? (
                                <Surface><EmptyState title="Tidak ada pengguna sesuai filter." /></Surface>
                            ) : filteredUsers.map((u) => (
                                <Surface key={u.id} className="space-y-2.5">
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0 space-y-0.5">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <span className="font-semibold text-[var(--ui-text)] truncate">{u.webUsername}</span>
                                                {u.role === 'admin' && (
                                                    <span className="text-[11px] text-[var(--ui-muted)]">Admin</span>
                                                )}
                                            </div>
                                            <div className="num text-[11px] text-[var(--ui-muted)] flex flex-wrap items-center gap-1.5">
                                                <span className="truncate">MC: {u.mcUsername || '-'}</span>
                                                {u.mcVerified && (
                                                    <span className="inline-flex items-center gap-1 text-[var(--ui-green)]" title="Username MC terverifikasi">
                                                        <CheckCircle2 size={12} strokeWidth={1.7} aria-hidden="true" />
                                                        <span className="sr-only">Terverifikasi</span>
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                        {u.status === 'active' ? (
                                            <span className="text-[11px] font-medium text-[var(--ui-green)] shrink-0">Aktif</span>
                                        ) : (
                                            <StatusBadge tone={statusTone(u.status)}>
                                                {STATUS_LABEL[u.status] || u.status}
                                            </StatusBadge>
                                        )}
                                    </div>
                                    <div className="pt-2 border-t border-[var(--ui-border)]/70">
                                        {renderUserActions(u)}
                                    </div>
                                </Surface>
                            ))}
                        </div>

                        <Surface padded={false} className="hidden md:block overflow-x-auto">
                            <table className="table table-xs w-full">
                                <thead>
                                    <tr className="text-[11px] text-[var(--ui-muted)] border-b border-[var(--ui-border)]">
                                        <th>Username Web</th>
                                        <th>Username MC</th>
                                        <th>Peran</th>
                                        <th>Status</th>
                                        <th className="text-right">Aksi</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredUsers.length === 0 ? (
                                        <tr><td colSpan={5} className="p-0"><EmptyState title="Tidak ada pengguna sesuai filter." /></td></tr>
                                    ) : filteredUsers.map((u) => (
                                        <tr key={u.id} className="border-b border-[var(--ui-border)]/60">
                                            <td className="font-medium text-[var(--ui-text)]">{u.webUsername}</td>
                                            <td className="num text-[var(--ui-muted)]">
                                                <span className="inline-flex items-center gap-1.5">
                                                    <span>{u.mcUsername || '-'}</span>
                                                    {u.mcVerified && (
                                                        <span className="inline-flex items-center text-[var(--ui-green)]" title="Username MC terverifikasi">
                                                            <CheckCircle2 size={13} strokeWidth={1.7} aria-hidden="true" />
                                                            <span className="sr-only">Terverifikasi</span>
                                                        </span>
                                                    )}
                                                </span>
                                            </td>
                                            <td className="text-[11px] text-[var(--ui-muted)]">{u.role === 'admin' ? 'Admin' : 'Pengguna'}</td>
                                            <td>
                                                {u.status === 'active' ? (
                                                    <span className="text-[11px] font-medium text-[var(--ui-green)]">Aktif</span>
                                                ) : (
                                                    <StatusBadge tone={statusTone(u.status)}>
                                                        {STATUS_LABEL[u.status] || u.status}
                                                    </StatusBadge>
                                                )}
                                            </td>
                                            <td className="text-right">
                                                {renderUserActions(u)}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </Surface>
                    </>
                ) : tab === 'guest' ? (
                    <div className="space-y-3 max-w-3xl">
                        {bridge?.enabled && (
                            <Surface className="space-y-3">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="inline-flex items-center gap-1.5 font-semibold text-sm text-[var(--ui-text)]">
                                        <span>Transaksi Otomatis</span>
                                        <HelperTip
                                            label="Penjelasan Transaksi Otomatis"
                                            text="Koneksi langsung (Bridge) ke plugin toko server untuk beli, jual, dan cek tas tanpa bot manual."
                                        />
                                    </span>
                                    {bridge.online ? (
                                        <span className="inline-flex items-center gap-1.5 text-[11px] num font-medium text-[var(--ui-green)]">
                                            <span className="w-1.5 h-1.5 rounded-full bg-[var(--ui-green)]" aria-hidden="true" />
                                            <span>Online v{bridge.apiVersion || 1}</span>
                                        </span>
                                    ) : (
                                        <StatusBadge tone="danger" dot>Offline</StatusBadge>
                                    )}
                                    <span className="text-[11px] num text-[var(--ui-muted)]">
                                        {bridge.authScheme}
                                    </span>
                                    <div className="ml-auto flex flex-wrap items-center gap-1.5">
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            disabled={!bridge.online || Boolean(syncingBridgeKind)}
                                            onClick={() => void handleBridgeSync({ kinds: AUTO_SYNC_KINDS })}
                                        >
                                            <RefreshCw size={12} strokeWidth={1.6} aria-hidden="true" />
                                            <span>{syncingBridgeKind === 'all' ? 'Menyinkron...' : 'Sinkron Semua'}</span>
                                        </Button>
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            disabled={!bridge.online || Boolean(syncingBridgeKind)}
                                            onClick={() => setForceShopOpen(true)}
                                            className="border-[var(--ui-yellow)]/35 text-[var(--ui-yellow)] hover:bg-[var(--ui-yellow)]/10"
                                        >
                                            <AlertTriangle size={12} strokeWidth={1.6} aria-hidden="true" />
                                            <span>{syncingBridgeKind === 'force-shop' ? 'Memproses...' : 'Sinkron Paksa Shop'}</span>
                                        </Button>
                                    </div>
                                </div>
                                <div className="grid grid-cols-3 gap-2 text-[11px] num">
                                    <div className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70">
                                        <div className="text-[var(--ui-muted)] font-sans">TPS</div>
                                        <div className="text-[var(--ui-text)] mt-0.5">{bridge.tps != null ? `${bridge.tps.toFixed(1)} / 20` : '-'}</div>
                                    </div>
                                    <div className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70">
                                        <div className="text-[var(--ui-muted)] font-sans">Pemain</div>
                                        <div className="text-[var(--ui-text)] mt-0.5">
                                            {bridge.onlinePlayers != null ? `${bridge.onlinePlayers}${bridge.maxPlayers != null ? ` / ${bridge.maxPlayers}` : ''}` : '-'}
                                        </div>
                                    </div>
                                    <div className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70">
                                        <div className="text-[var(--ui-muted)] font-sans">Fitur Aktif</div>
                                        <div className="text-[var(--ui-text)] mt-0.5">{activeCaps.length}</div>
                                    </div>
                                </div>
                                {isBridgePrimary && (
                                    <div className="flex flex-wrap gap-1.5">
                                        {AUTO_SYNC_KINDS.map((kind) => (
                                            <Button
                                                key={kind}
                                                variant="secondary"
                                                size="sm"
                                                disabled={!bridge.online || Boolean(syncingBridgeKind)}
                                                onClick={() => void handleBridgeSync({ kinds: [kind] })}
                                                className="capitalize"
                                            >
                                                {syncingBridgeKind === kind ? `Menyinkron ${kind}...` : `Sinkron ${kind}`}
                                            </Button>
                                        ))}
                                    </div>
                                )}
                                {isBridgePrimary && (
                                    <div className="border-t border-[var(--ui-border)] pt-2.5 text-[11px]">
                                        <div className="text-[var(--ui-muted)] mb-1.5">
                                            Pemain Online ({(guest.onlinePlayerList || []).length || (bridge.onlinePlayers ?? 0)})
                                        </div>
                                        {(guest.onlinePlayerList || []).length === 0 ? (
                                            <div className="text-[var(--ui-muted)]">{bridge.online ? 'Belum ada pemain online.' : 'Transaksi Otomatis sedang offline.'}</div>
                                        ) : (
                                            <div className="flex flex-wrap gap-1.5">
                                                {guest.onlinePlayerList.map((raw, idx) => {
                                                    const p = typeof raw === 'string' ? { name: raw, ping: null } : raw
                                                    const pName = p?.name || String(raw || '')
                                                    return (
                                                        <span
                                                            key={`${pName}-${idx}`}
                                                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--ui-bg)]/70 num text-[var(--ui-text)]"
                                                        >
                                                            <span>{pName}</span>
                                                            <span className="text-[11px] text-[var(--ui-muted)]">{p?.ping != null ? `${p.ping}ms` : '-'}</span>
                                                        </span>
                                                    )
                                                })}
                                            </div>
                                        )}
                                    </div>
                                )}
                                {activeCaps.length > 0 && (
                                    <details className="border-t border-[var(--ui-border)] pt-2">
                                        <summary className="text-[11px] text-[var(--ui-muted)] hover:text-[var(--ui-text)] select-none list-none inline-flex items-center gap-1.5">
                                            <span>Detail endpoint aktif ({activeCaps.length})</span>
                                            <ChevronDown size={13} strokeWidth={1.6} aria-hidden="true" />
                                        </summary>
                                        <div className="num text-[11px] text-[var(--ui-muted)] mt-1.5 leading-relaxed">
                                            {activeCaps.join(', ')}
                                        </div>
                                    </details>
                                )}
                            </Surface>
                        )}
                        {isBridgePrimary ? (
                            <details className="group rounded-xl border border-[var(--ui-border)] bg-[var(--ui-surface)]/60">
                                <summary className="px-3.5 py-3 flex items-center justify-between gap-2 text-xs font-medium text-[var(--ui-muted)] hover:text-[var(--ui-text)] select-none list-none">
                                    <span className="flex items-center gap-2">
                                        <span>Bot Tamu Opsional (Fallback)</span>
                                        <span className={`text-[11px] font-normal ${guestOnline ? 'text-[var(--ui-green)]' : 'text-[var(--ui-muted)]'}`}>
                                            {guestOnline ? 'Online' : (guest.state?.status || 'offline')}
                                        </span>
                                    </span>
                                    <ChevronDown size={14} strokeWidth={1.6} aria-hidden="true" className="transition-transform group-open:rotate-180" />
                                </summary>
                                <div className="p-3.5 pt-3 border-t border-[var(--ui-border)]/70">
                                    {guestBotContent(true)}
                                </div>
                            </details>
                        ) : guestBotContent(false)}
                    </div>
                ) : tab === 'settings' ? (
                    <div className="max-w-2xl space-y-3">
                        <Surface className="space-y-3">
                            <label className="flex items-center justify-between gap-3 cursor-pointer">
                                <div>
                                    <div className="text-[var(--ui-text)] font-medium">Buka Pendaftaran</div>
                                    <div className="text-[11px] text-[var(--ui-muted)]">Izinkan pemain baru mendaftar (menunggu persetujuan admin)</div>
                                </div>
                                <input
                                    type="checkbox"
                                    className="toggle toggle-sm"
                                    checked={Boolean(settings.registrationEnabled)}
                                    onChange={(e) => void handleSettingPatch({ registrationEnabled: e.target.checked })}
                                />
                            </label>

                            <label className="flex items-center justify-between gap-3 cursor-pointer border-t border-[var(--ui-border)] pt-3">
                                <div>
                                    <div className="flex flex-wrap items-center gap-1.5 text-[var(--ui-text)] font-medium">
                                        <span>Sambung Otomatis Bot Tamu</span>
                                        {isBridgePrimary && (
                                            <span className="text-[11px] font-normal text-[var(--ui-muted)]">(Khusus mode Bot)</span>
                                        )}
                                    </div>
                                    <div className="text-[11px] text-[var(--ui-muted)]">Otomatis hubungkan {guest.username || 'mc-esgui'} saat server web menyala</div>
                                </div>
                                <input
                                    type="checkbox"
                                    className="toggle toggle-sm"
                                    checked={Boolean(settings.guestAutoConnect)}
                                    onChange={(e) => void handleSettingPatch({ guestAutoConnect: e.target.checked })}
                                />
                            </label>

                            <div className="flex items-center justify-between gap-3 border-t border-[var(--ui-border)] pt-3">
                                <div>
                                    <div className="flex flex-wrap items-center gap-1.5 text-[var(--ui-text)] font-medium">
                                        <span>Maksimum Bot Aktif</span>
                                        {isBridgePrimary && (
                                            <span className="text-[11px] font-normal text-[var(--ui-muted)]">(Khusus mode Bot)</span>
                                        )}
                                    </div>
                                    <div className="text-[11px] text-[var(--ui-muted)]">Total bot online termasuk {guest.username || 'mc-esgui'} (1-20)</div>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <Input
                                        type="number"
                                        inputSize="sm"
                                        min={1}
                                        max={20}
                                        aria-label="Maksimum bot aktif"
                                        value={maxBotsDraft}
                                        onChange={(e) => {
                                            maxBotsDirtyRef.current = true
                                            setMaxBotsDraft(Number(e.target.value))
                                        }}
                                        className="w-16 num text-center"
                                    />
                                    <Button
                                        variant="primary"
                                        size="sm"
                                        onClick={() => void handleSettingPatch({ maxConcurrentBots: maxBotsDraft })}
                                    >
                                        Simpan
                                    </Button>
                                </div>
                            </div>
                        </Surface>

                        <Surface className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                    <Clock size={15} strokeWidth={1.6} aria-hidden="true" className="text-[var(--ui-accent)]" />
                                    <div>
                                        <div className="text-[var(--ui-text)] font-medium">Penjadwal Sinkron Otomatis (Cron)</div>
                                        <div className="text-[11px] text-[var(--ui-muted)]">
                                            {isBridgePrimary
                                                ? 'Menjalankan sinkron publik lewat Transaksi Otomatis (min 5 menit)'
                                                : `Menjalankan sinkron publik lewat ${guest.username || 'mc-esgui'} saat online (min 5 menit)`}
                                        </div>
                                    </div>
                                </div>
                                <div className="flex items-center gap-2">
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        disabled={!canAdminSync || guest.syncRunning || autoSyncStatus.running || (autoSyncCfg.kinds || []).length === 0}
                                        onClick={() => void handleGuestAction('/api/admin/guest/auto-sync/run')}
                                    >
                                        <Play size={12} strokeWidth={1.6} aria-hidden="true" />
                                        <span>{autoSyncStatus.running ? `Berjalan ${autoSyncStatus.currentKind || ''}...` : 'Jalankan Sekarang'}</span>
                                    </Button>
                                    <input
                                        type="checkbox"
                                        className="toggle toggle-sm"
                                        aria-label="Aktifkan penjadwal sinkron otomatis"
                                        checked={Boolean(autoSyncCfg.enabled)}
                                        onChange={(e) => void handleSettingPatch({ autoSync: { enabled: e.target.checked } })}
                                    />
                                </div>
                            </div>

                            <div className="border-t border-[var(--ui-border)] pt-3 space-y-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-[11px] text-[var(--ui-muted)] mr-1">Preset:</span>
                                    {CRON_PRESETS.map((p) => {
                                        const active = autoSyncCfg.cron === p.expr
                                        return (
                                            <button
                                                key={p.expr}
                                                type="button"
                                                onClick={() => {
                                                    cronDirtyRef.current = false
                                                    setCronDraft(p.expr)
                                                    void handleSettingPatch({ autoSync: { cron: p.expr } })
                                                }}
                                                className={`h-8 md:h-7 px-2.5 rounded-lg border num text-[11px] font-medium transition-colors ${
                                                    active
                                                        ? 'bg-[var(--ui-hover)] text-[var(--ui-accent)] border-[var(--ui-accent)]/35'
                                                        : 'bg-[var(--ui-bg)] text-[var(--ui-muted)] border-[var(--ui-border)] hover:text-[var(--ui-text)]'
                                                }`}
                                            >
                                                {p.label}
                                            </button>
                                        )
                                    })}
                                </div>

                                <form
                                    onSubmit={(e) => {
                                        e.preventDefault()
                                        void handleSettingPatch({ autoSync: { cron: cronDraft } })
                                    }}
                                    className="flex flex-wrap items-center gap-2"
                                >
                                    <Input
                                        type="text"
                                        inputSize="sm"
                                        value={cronDraft}
                                        onChange={(e) => {
                                            cronDirtyRef.current = true
                                            setCronDraft(e.target.value)
                                        }}
                                        placeholder="0 */6 * * *"
                                        aria-label="Ekspresi cron"
                                        className="flex-1 min-w-[160px] font-mono num"
                                    />
                                    <Button
                                        type="submit"
                                        variant="primary"
                                        size="sm"
                                    >
                                        Simpan Cron
                                    </Button>
                                </form>
                                <div className="text-[11px] text-[var(--ui-muted)]">
                                    Format: <span className="font-mono">menit jam tgl bln hari</span> (zona waktu: <span className="num">{autoSyncStatus.timezone || 'lokal'}</span>)
                                </div>
                            </div>

                            <div className="border-t border-[var(--ui-border)] pt-3 space-y-1.5">
                                <div className="text-[11px] text-[var(--ui-muted)]">Dataset</div>
                                <div className="flex flex-wrap gap-1.5">
                                    {AUTO_SYNC_KINDS.map((kind) => {
                                        const checked = (autoSyncCfg.kinds || []).includes(kind)
                                        return (
                                            <button
                                                key={kind}
                                                type="button"
                                                aria-pressed={checked}
                                                onClick={() => handleAutoSyncToggleKind(kind)}
                                                className={`h-8 md:h-7 px-3 rounded-lg border capitalize text-xs font-medium transition-colors ${
                                                    checked
                                                        ? 'bg-[var(--ui-hover)] text-[var(--ui-accent)] border-[var(--ui-accent)]/35'
                                                        : 'bg-[var(--ui-bg)] text-[var(--ui-muted)] border-[var(--ui-border)]'
                                                }`}
                                            >
                                                {kind}
                                            </button>
                                        )
                                    })}
                                </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 border-t border-[var(--ui-border)] pt-3 text-[11px] num">
                                <div className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70">
                                    <div className="text-[var(--ui-muted)] font-sans">Jadwal Berikutnya</div>
                                    <div className="text-[var(--ui-text)] mt-0.5">{formatScheduleTime(autoSyncStatus.nextRunAt)}</div>
                                </div>
                                <div className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70">
                                    <div className="text-[var(--ui-muted)] font-sans">Terakhir Jalan</div>
                                    <div className="text-[var(--ui-text)] mt-0.5">{formatScheduleTime(autoSyncStatus.lastRunAt)}</div>
                                </div>
                                <div className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70">
                                    <div className="text-[var(--ui-muted)] font-sans mb-1">Hasil Terakhir</div>
                                    <StatusBadge tone={autoSyncTone(autoSyncStatus.lastResult, autoSyncStatus.running)}>
                                        {autoSyncStatus.running ? 'berjalan' : (autoSyncStatus.lastResult || 'idle')}
                                    </StatusBadge>
                                    {autoSyncStatus.lastMessage && (
                                        <div className="text-[11px] text-[var(--ui-muted)] truncate mt-1 font-sans" title={autoSyncStatus.lastMessage}>
                                            {autoSyncStatus.lastMessage}
                                        </div>
                                    )}
                                </div>
                            </div>
                        </Surface>
                    </div>
                ) : (
                    <div className="max-w-3xl space-y-2.5">
                        <div className="flex items-center gap-1.5 text-xs text-[var(--ui-muted)]">
                            <span>Daftar Perubahan Server</span>
                            <HelperTip
                                label="Penjelasan Perubahan Server"
                                text="Peringatan ketika struktur menu atau command di server (drift) berubah dari pola yang biasa dibaca bot."
                            />
                        </div>
                        {driftWarnings.length === 0 ? (
                            <Surface>
                                <EmptyState title="Tidak ada peringatan perubahan server" description="Struktur menu server cocok dengan pembacaan bot." className="py-4" />
                            </Surface>
                        ) : driftWarnings.map((w, i) => (
                            <div key={i} className="p-3 rounded-xl border border-[var(--ui-yellow)]/30 bg-[var(--ui-yellow)]/10 text-xs flex items-start gap-2.5">
                                <AlertTriangle size={15} strokeWidth={1.6} aria-hidden="true" className="text-[var(--ui-yellow)] shrink-0 mt-0.5" />
                                <div>
                                    <div className="text-[11px] font-semibold capitalize text-[var(--ui-yellow)]">{w.kind}</div>
                                    <div className="num text-[var(--ui-text)] mt-0.5">{w.message}</div>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            <Sheet
                open={forceShopOpen}
                onClose={() => setForceShopOpen(false)}
                variant="modal"
                maxWidthClass="sm:max-w-sm"
                title="Konfirmasi Sinkron Paksa Shop"
                ariaLabel="Konfirmasi sinkron paksa shop"
            >
                <div className="p-4 space-y-4 text-xs">
                    <p className="text-[var(--ui-muted)] leading-relaxed">
                        Data shop lokal akan ditimpa oleh hasil Transaksi Otomatis meskipun jumlah item turun drastis (&gt;50%). Lanjutkan hanya jika kamu yakin katalog di server memang berubah.
                    </p>
                    <div className="flex items-center justify-end gap-2">
                        <Button variant="secondary" size="md" onClick={() => setForceShopOpen(false)}>
                            Batal
                        </Button>
                        <Button
                            variant="secondary"
                            size="md"
                            onClick={() => void handleConfirmForceSyncShop()}
                            className="border-[var(--ui-yellow)]/45 bg-[var(--ui-yellow)]/15 text-[var(--ui-yellow)] font-semibold hover:bg-[var(--ui-yellow)]/25"
                        >
                            Sinkron Paksa
                        </Button>
                    </div>
                </div>
            </Sheet>
            <Sheet
                open={Boolean(deleteUserTarget)}
                onClose={() => setDeleteUserTarget(null)}
                variant="modal"
                maxWidthClass="sm:max-w-sm"
                title="Hapus Pengguna"
                ariaLabel="Konfirmasi hapus pengguna"
            >
                <div className="p-4 space-y-4 text-xs">
                    <p className="text-[var(--ui-muted)] leading-relaxed">
                        Hapus permanen pengguna <strong className="text-[var(--ui-text)]">{deleteUserTarget?.webUsername}</strong> beserta seluruh sesi dan data pribadinya? Tindakan ini tidak bisa dibatalkan.
                    </p>
                    <div className="flex items-center justify-end gap-2">
                        <Button variant="secondary" size="md" onClick={() => setDeleteUserTarget(null)}>
                            Batal
                        </Button>
                        <Button variant="danger-solid" size="md" onClick={() => void handleConfirmDeleteUser()}>
                            Hapus Permanen
                        </Button>
                    </div>
                </div>
            </Sheet>
        </div>
    )
}
