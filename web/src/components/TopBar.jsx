import { useEffect, useRef, useState } from 'react'
import { AlignJustify, LogIn, LogOut, Moon, Power, PowerOff, RefreshCw, Rows3, Sun, User, Users, Wallet } from 'lucide-react'
import { fmtDateTime, fmtMoney } from '../format.js'
import { Button } from './ui/index.js'

function mcInfo(mcState, cooldownLeft) {
    const status = mcState?.status || 'offline'
    if (status === 'online') {
        return {
            label: mcState?.busy ? 'Sibuk' : 'Online',
            detail: mcState?.busy ? 'Bot sedang menjalankan tugas' : 'Bot terhubung ke server',
            dotCls: mcState?.busy ? 'bg-[var(--ui-yellow)]' : 'bg-[var(--ui-green)]',
            textCls: mcState?.busy ? 'text-[var(--ui-yellow)]' : 'text-[var(--ui-text)]'
        }
    }
    if (status === 'connecting') {
        return {
            label: 'Konek...',
            detail: 'Menghubungkan bot ke server',
            dotCls: 'bg-[var(--ui-yellow)]',
            textCls: 'text-[var(--ui-yellow)]'
        }
    }
    if (status === 'cooldown' && cooldownLeft > 0) {
        return {
            label: `${cooldownLeft}d`,
            detail: `Menunggu jeda koneksi (${cooldownLeft} detik)`,
            dotCls: 'bg-[var(--ui-yellow)]',
            textCls: 'text-[var(--ui-yellow)]'
        }
    }
    if (status === 'error') {
        return {
            label: 'Error',
            detail: mcState?.message || 'Gagal terhubung ke server',
            dotCls: 'bg-[var(--ui-red)]',
            textCls: 'text-[var(--ui-red)]'
        }
    }
    return {
        label: 'Offline',
        detail: mcState?.message || 'Bot belum terhubung',
        dotCls: 'bg-[var(--ui-muted)]/60',
        textCls: 'text-[var(--ui-muted)]'
    }
}

export function TopBar({
    state,
    user = null,
    cooldownLeft,
    backendOffline,
    density = 'comfortable',
    onDensityChange,
    theme = 'dark',
    onThemeChange,
    onConnect,
    onDisconnect,
    onRefreshBalance,
    onOpenAuth,
    onOpenAccount,
    onLogout,
    connecting
}) {
    const mcState = state?.mcState || { status: 'offline' }
    const mc = mcInfo(mcState, cooldownLeft)
    const proxyUp = state?.proxyUp
    const isActive = Boolean(user && user.status === 'active')
    const isPending = Boolean(user && user.status !== 'active')
    const isGuest = !user
    const isOnline = mcState.status === 'online'
    const isConnecting = mcState.status === 'connecting' || connecting
    const bridgeReady = state?.dataSource === 'bridge' && Boolean(state?.bridgeOnline)
    const canRefreshBal = isOnline || bridgeReady
    const guestOnline = Boolean(state?.guestOnline)
    const onlineCount = isOnline && state?.onlinePlayers != null
        ? state.onlinePlayers
        : (state?.guestOnlinePlayers ?? state?.onlinePlayers ?? null)
    const onlineList = isOnline && Array.isArray(state?.onlinePlayerList) && state.onlinePlayerList.length > 0
        ? state.onlinePlayerList
        : (Array.isArray(state?.guestOnlinePlayerList) ? state.guestOnlinePlayerList : [])

    const [openMenu, setOpenMenu] = useState(null) // 'status' | 'players' | null
    const [popoverPos, setPopoverPos] = useState({ top: 56, left: 12, right: null })
    const statusBtnRef = useRef(null)
    const playersBtnRef = useRef(null)
    const panelRef = useRef(null)

    useEffect(() => {
        if (!openMenu) return
        const updatePos = () => {
            if (openMenu === 'status') {
                const rect = statusBtnRef.current?.getBoundingClientRect()
                if (!rect) return
                const left = Math.max(8, Math.min(window.innerWidth - 260, rect.left))
                setPopoverPos({ top: rect.bottom + 8, left, right: null })
            } else {
                const rect = playersBtnRef.current?.getBoundingClientRect()
                if (!rect) return
                const right = Math.max(8, Math.min(window.innerWidth - 248, window.innerWidth - rect.right))
                setPopoverPos({ top: rect.bottom + 8, left: null, right })
            }
        }
        updatePos()
        const onKey = (ev) => {
            if (ev.key === 'Escape') {
                const prevBtn = openMenu === 'status' ? statusBtnRef.current : playersBtnRef.current
                setOpenMenu(null)
                prevBtn?.focus?.()
            }
        }
        const onPointer = (ev) => {
            if (statusBtnRef.current?.contains(ev.target)) return
            if (playersBtnRef.current?.contains(ev.target)) return
            if (panelRef.current?.contains(ev.target)) return
            setOpenMenu(null)
        }
        window.addEventListener('keydown', onKey)
        window.addEventListener('pointerdown', onPointer)
        window.addEventListener('resize', updatePos)
        return () => {
            window.removeEventListener('keydown', onKey)
            window.removeEventListener('pointerdown', onPointer)
            window.removeEventListener('resize', updatePos)
        }
    }, [openMenu])

    const toggleTheme = () => onThemeChange?.(theme === 'dark' ? 'light' : 'dark')
    const toggleDensity = () => onDensityChange?.(density === 'compact' ? 'comfortable' : 'compact')

    const statusDotCls = proxyUp === false
        ? 'bg-[var(--ui-red)]'
        : isActive
            ? (isOnline ? mc.dotCls : bridgeReady ? 'bg-[var(--ui-green)]' : mc.dotCls)
            : (guestOnline || bridgeReady)
                ? 'bg-[var(--ui-green)]'
                : 'bg-[var(--ui-muted)]/60'

    const statusWord = proxyUp === false
        ? 'Putus'
        : isActive
            ? (isOnline ? mc.label : bridgeReady ? 'Otomatis' : mc.label)
            : isGuest
                ? ((guestOnline || bridgeReady) ? 'Online' : 'Tamu')
                : user.status === 'pending'
                    ? 'Menunggu'
                    : user.status

    const statusTextCls = proxyUp === false
        ? 'text-[var(--ui-red)]'
        : isActive
            ? (isOnline ? mc.textCls : bridgeReady ? 'text-[var(--ui-green)]' : mc.textCls)
            : bridgeReady
                ? 'text-[var(--ui-green)]'
                : 'text-[var(--ui-muted)]'

    return (
        <header
            className="bg-[var(--ui-surface)] border-b border-[var(--ui-border)] px-3 sm:px-4 flex items-center justify-between gap-2 shrink-0"
            style={{
                paddingTop: 'env(safe-area-inset-top)',
                height: 'calc(var(--ui-topbar-h) + env(safe-area-inset-top))'
            }}
        >
            <div className="flex items-center gap-2.5 min-w-0">
                <span className="num font-semibold text-sm tracking-tight text-[var(--ui-text)] shrink-0">
                    mc-esgui
                </span>
                <span className="h-3.5 w-px bg-[var(--ui-border)] shrink-0" aria-hidden="true" />
                <button
                    ref={statusBtnRef}
                    type="button"
                    aria-label="Status koneksi server dan bot"
                    aria-expanded={openMenu === 'status'}
                    aria-haspopup="dialog"
                    onClick={() => setOpenMenu((m) => (m === 'status' ? null : 'status'))}
                    className="inline-flex items-center gap-1.5 h-8 px-2 -mx-2 rounded-lg text-xs font-medium hover:bg-[var(--ui-hover)] transition-colors shrink-0"
                    title="Lihat status koneksi"
                >
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDotCls}`} aria-hidden="true" />
                    <span className={statusTextCls}>{statusWord}</span>
                </button>
            </div>

            <div className="flex items-center gap-1 shrink-0">
                <Button
                    variant="ghost"
                    size="bar"
                    iconOnly
                    onClick={toggleDensity}
                    aria-label={density === 'compact' ? 'Ubah ke tampilan nyaman' : 'Ubah ke tampilan rapat'}
                    title={density === 'compact' ? 'Kerapatan: Rapat (klik untuk Nyaman)' : 'Kerapatan: Nyaman (klik untuk Rapat)'}
                    className="hidden md:inline-flex shrink-0"
                >
                    {density === 'compact'
                        ? <AlignJustify size={15} strokeWidth={1.6} aria-hidden="true" />
                        : <Rows3 size={15} strokeWidth={1.6} aria-hidden="true" />
                    }
                </Button>

                <Button
                    variant="ghost"
                    size="bar"
                    iconOnly
                    onClick={toggleTheme}
                    aria-label={theme === 'dark' ? 'Ganti ke tema terang' : 'Ganti ke tema gelap'}
                    title={theme === 'dark' ? 'Ganti ke tema terang' : 'Ganti ke tema gelap'}
                    className="hidden md:inline-flex shrink-0"
                >
                    {theme === 'dark'
                        ? <Sun size={15} strokeWidth={1.6} aria-hidden="true" />
                        : <Moon size={15} strokeWidth={1.6} aria-hidden="true" />
                    }
                </Button>

                <button
                    ref={playersBtnRef}
                    type="button"
                    aria-label={`Pemain online: ${onlineCount ?? 'tidak diketahui'}`}
                    aria-expanded={openMenu === 'players'}
                    aria-haspopup="dialog"
                    onClick={() => setOpenMenu((m) => (m === 'players' ? null : 'players'))}
                    className="inline-flex items-center gap-1.5 h-8 px-2 rounded-lg text-xs text-[var(--ui-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-hover)] transition-colors shrink-0"
                    title="Pemain online"
                >
                    <Users
                        size={15}
                        strokeWidth={1.6}
                        aria-hidden="true"
                        className={onlineCount > 0 ? 'text-[var(--ui-green)]' : 'text-[var(--ui-muted)]'}
                    />
                    <span className="num text-[var(--ui-text)]">{onlineCount ?? '-'}</span>
                </button>

                {isActive && (
                    <>
                        <span className="hidden sm:block h-3.5 w-px bg-[var(--ui-border)] mx-0.5 shrink-0" aria-hidden="true" />
                        <div
                            className="inline-flex items-center gap-1.5 h-8 px-2 rounded-lg text-xs text-[var(--ui-text)] shrink-0"
                            title={state?.balanceUpdatedAt ? `Diperbarui ${fmtDateTime(state.balanceUpdatedAt)}` : 'Saldo belum tersimpan'}
                        >
                            <Wallet size={14} strokeWidth={1.6} aria-hidden="true" className="text-[var(--ui-muted)] shrink-0" />
                            <span className="num truncate max-w-[92px] sm:max-w-none">{fmtMoney(state?.balance)}</span>
                            <button
                                type="button"
                                aria-label="Segarkan saldo"
                                className="hidden md:inline-flex items-center justify-center w-6 h-6 rounded-md text-[var(--ui-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-hover)] disabled:opacity-40"
                                disabled={!canRefreshBal || mcState.busy || backendOffline}
                                onClick={onRefreshBalance}
                                title={bridgeReady && !isOnline ? 'Cek ulang saldo via Transaksi Otomatis' : 'Cek ulang saldo (/bal)'}
                            >
                                <RefreshCw size={12} strokeWidth={1.6} aria-hidden="true" />
                            </button>
                        </div>

                        {isOnline ? (
                            <Button
                                variant="ghost"
                                size="bar"
                                iconOnly
                                aria-label="Putuskan bot"
                                title="Putuskan bot"
                                disabled={backendOffline}
                                onClick={onDisconnect}
                                className="hidden md:inline-flex shrink-0 text-[var(--ui-red)] hover:text-[var(--ui-red)] hover:bg-[var(--ui-red)]/10"
                            >
                                <PowerOff size={15} strokeWidth={1.6} aria-hidden="true" />
                            </Button>
                        ) : (
                            <Button
                                variant="ghost"
                                size="bar"
                                iconOnly
                                aria-label="Hubungkan bot"
                                title={cooldownLeft > 0 ? `Tunggu ${cooldownLeft} detik` : isConnecting ? 'Menghubungkan...' : 'Hubungkan bot'}
                                disabled={backendOffline || isConnecting || cooldownLeft > 0}
                                onClick={onConnect}
                                className="hidden md:inline-flex shrink-0 text-[var(--ui-green)] hover:text-[var(--ui-green)] hover:bg-[var(--ui-green)]/10"
                            >
                                <Power size={15} strokeWidth={1.6} aria-hidden="true" />
                            </Button>
                        )}
                    </>
                )}

                {isGuest ? (
                    <Button
                        variant="primary"
                        size="bar"
                        onClick={onOpenAuth}
                        className="ml-1 shrink-0"
                    >
                        <LogIn size={14} strokeWidth={1.7} aria-hidden="true" />
                        <span>Masuk</span>
                    </Button>
                ) : (
                    <div className="hidden md:flex items-center gap-1 ml-0.5">
                        {isPending && (
                            <Button
                                variant="ghost"
                                size="bar"
                                onClick={onOpenAccount}
                                title={`Akun (${user.webUsername})`}
                                className="text-[var(--ui-text)]"
                            >
                                <User size={14} strokeWidth={1.6} aria-hidden="true" />
                                <span>{user.webUsername}</span>
                            </Button>
                        )}
                        <Button
                            variant="ghost"
                            size="bar"
                            iconOnly
                            onClick={onLogout}
                            aria-label="Keluar"
                            title={`Keluar (${user.webUsername})`}
                            className="shrink-0"
                        >
                            <LogOut size={15} strokeWidth={1.6} aria-hidden="true" />
                        </Button>
                    </div>
                )}
            </div>

            {openMenu === 'status' && (
                <div
                    ref={panelRef}
                    role="dialog"
                    aria-label="Status koneksi"
                    className="fixed z-50 w-64 rounded-xl border border-[var(--ui-border)] bg-[var(--ui-surface)] shadow-lg p-3 space-y-2.5 text-xs"
                    style={{ top: `${popoverPos.top}px`, left: `${popoverPos.left}px` }}
                >
                    <div className="font-semibold text-[var(--ui-text)]">Status Koneksi</div>
                    <div className="space-y-1.5 text-[11px]">
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-[var(--ui-muted)]">Jalur server (ViaProxy)</span>
                            <span className={`font-medium ${proxyUp === true ? 'text-[var(--ui-green)]' : proxyUp === false ? 'text-[var(--ui-red)]' : 'text-[var(--ui-muted)]'}`}>
                                {proxyUp === true ? 'Aktif' : proxyUp === false ? 'Putus' : 'N/A'}
                            </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-[var(--ui-muted)]">{isActive ? 'Bot pribadi' : 'Bot tamu'}</span>
                            <span className={`font-medium ${isActive ? (isOnline ? 'text-[var(--ui-green)]' : 'text-[var(--ui-muted)]') : (guestOnline ? 'text-[var(--ui-green)]' : 'text-[var(--ui-muted)]')}`}>
                                {isActive ? mc.label : (guestOnline ? 'Online' : 'Offline')}
                            </span>
                        </div>
                        {(mcState.message || isActive) && (
                            <div className="text-[var(--ui-muted)] leading-snug pt-0.5">
                                {isActive ? mc.detail : (guestOnline ? 'Menampilkan data publik dari bot tamu.' : 'Bot tamu sedang offline.')}
                            </div>
                        )}
                    </div>
                    {isActive && (
                        <div className="pt-2 border-t border-[var(--ui-border)]">
                            {isOnline ? (
                                <Button
                                    variant="danger"
                                    size="md"
                                    fullWidth
                                    disabled={backendOffline}
                                    onClick={() => { setOpenMenu(null); onDisconnect?.() }}
                                >
                                    <PowerOff size={13} strokeWidth={1.6} aria-hidden="true" />
                                    <span>Putuskan Bot</span>
                                </Button>
                            ) : (
                                <Button
                                    variant="success"
                                    size="md"
                                    fullWidth
                                    disabled={backendOffline || isConnecting || cooldownLeft > 0}
                                    onClick={() => { setOpenMenu(null); onConnect?.() }}
                                >
                                    <Power size={13} strokeWidth={1.6} aria-hidden="true" />
                                    <span>{cooldownLeft > 0 ? `Tunggu ${cooldownLeft}d` : isConnecting ? 'Menghubungkan...' : 'Hubungkan Bot'}</span>
                                </Button>
                            )}
                        </div>
                    )}
                </div>
            )}

            {openMenu === 'players' && (
                <div
                    ref={panelRef}
                    role="dialog"
                    aria-label="Pemain online"
                    className="fixed z-50 w-60 max-h-72 flex flex-col rounded-xl border border-[var(--ui-border)] bg-[var(--ui-surface)] shadow-lg overflow-hidden"
                    style={{ top: `${popoverPos.top}px`, right: `${popoverPos.right}px` }}
                >
                    <div className="px-3 py-2 border-b border-[var(--ui-border)] flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-[var(--ui-text)]">Pemain Online</span>
                        <span className="num text-[var(--ui-muted)]">{onlineList.length || (onlineCount ?? 0)}</span>
                    </div>
                    <div className="overflow-y-auto p-1.5 space-y-0.5 text-xs">
                        {onlineList.length === 0 ? (
                            <div className="px-2 py-4 text-center text-[11px] text-[var(--ui-muted)]">
                                {guestOnline || isOnline ? 'Belum ada daftar pemain.' : 'Bot sedang offline.'}
                            </div>
                        ) : onlineList.map((raw, idx) => {
                            const p = typeof raw === 'string' ? { name: raw, ping: null } : raw
                            const pName = p?.name || String(raw || '')
                            return (
                                <div key={`${pName}-${idx}`} className="px-2 py-1.5 rounded-lg flex items-center justify-between gap-2 hover:bg-[var(--ui-hover)]">
                                    <span className="truncate num text-[var(--ui-text)]">{pName}</span>
                                    <span className="shrink-0 num text-[11px] text-[var(--ui-muted)]">
                                        {p?.ping != null ? `${p.ping}ms` : '-'}
                                    </span>
                                </div>
                            )
                        })}
                    </div>
                </div>
            )}
        </header>
    )
}
