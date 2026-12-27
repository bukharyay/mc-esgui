import { useState } from 'react'
import {
    Briefcase,
    LogIn,
    LogOut,
    Menu,
    MessageSquare,
    Moon,
    PanelLeftClose,
    PanelLeftOpen,
    Power,
    PowerOff,
    Receipt,
    RefreshCw,
    ScrollText,
    Shield,
    Store,
    Sun,
    TrendingUp,
    Trophy,
    User
} from 'lucide-react'
import { Button, SegmentedTabs, Sheet, StatusBadge } from './ui/index.js'

const GROUPS = [
    {
        label: 'Ekonomi',
        items: [
            { id: 'shop', label: 'Shop', mobileLabel: 'Shop', icon: Store, access: 'public' },
            { id: 'rank', label: 'Peringkat & Cuan', mobileLabel: 'Peringkat', icon: TrendingUp, access: 'public' },
            { id: 'riwayat', label: 'Riwayat', mobileLabel: 'Riwayat', icon: Receipt, access: 'active' }
        ]
    },
    {
        label: 'Server',
        items: [
            { id: 'jobs', label: 'Jobs', mobileLabel: 'Jobs', icon: Briefcase, access: 'public' },
            { id: 'quests', label: 'Quests', mobileLabel: 'Quests', icon: ScrollText, access: 'public' },
            { id: 'leaderboard', label: 'Leaderboard', mobileLabel: 'Top', icon: Trophy, access: 'public' },
            { id: 'chat', label: 'Chat', mobileLabel: 'Chat', icon: MessageSquare, access: 'active' }
        ]
    },
    {
        label: 'Sistem',
        items: [
            { id: 'sync', label: 'Sync', mobileLabel: 'Sync', icon: RefreshCw, access: 'active' },
            { id: 'account', label: 'Akun', mobileLabel: 'Akun', icon: User, access: 'auth' },
            { id: 'admin', label: 'Admin', mobileLabel: 'Admin', icon: Shield, access: 'admin' }
        ]
    }
]

const MOBILE_PRIMARY_IDS = ['shop', 'rank', 'jobs', 'quests']

function canSeeItem(item, user) {
    if (item.access === 'public') return true
    if (!user) return false
    if (item.access === 'auth') return true
    if (item.access === 'active') return user.status === 'active'
    if (item.access === 'admin') return user.role === 'admin' && user.status === 'active'
    return false
}

function itemCount(id, counts) {
    if (id === 'shop') return counts.shop
    if (id === 'jobs') return counts.jobs
    if (id === 'quests') return counts.quests
    if (id === 'riwayat') return counts.riwayat
    if (id === 'leaderboard') return counts.leaderboard
    return null
}

export function Sidebar({
    active,
    onChange,
    user = null,
    state = null,
    counts = {},
    syncRunning = false,
    width = 200,
    collapsed = false,
    onToggleCollapse,
    theme = 'dark',
    onThemeChange,
    density = 'comfortable',
    onDensityChange,
    cooldownLeft = 0,
    backendOffline = false,
    connecting = false,
    onConnect,
    onDisconnect,
    onRefreshBalance,
    onOpenAuth,
    onLogout
}) {
    const [menuOpen, setMenuOpen] = useState(false)
    const visibleGroups = GROUPS
        .map((g) => ({ ...g, items: g.items.filter((item) => canSeeItem(item, user)) }))
        .filter((g) => g.items.length > 0)
    const flatItems = visibleGroups.flatMap((g) => g.items)
    const mobilePrimary = MOBILE_PRIMARY_IDS
        .map((id) => flatItems.find((item) => item.id === id))
        .filter(Boolean)
    const mobileMore = flatItems.filter((item) => !MOBILE_PRIMARY_IDS.includes(item.id))
    const isMoreActive = mobileMore.some((item) => item.id === active)

    const isActiveUser = Boolean(user && user.status === 'active')
    const mcState = state?.mcState || { status: 'offline' }
    const isOnline = mcState.status === 'online'
    const isConnecting = mcState.status === 'connecting' || connecting
    const proxyUp = state?.proxyUp

    const handleSelect = (id) => {
        setMenuOpen(false)
        onChange(id)
    }

    return (
        <>
            <aside
                style={{ width: `${width}px` }}
                className="hidden md:flex flex-col shrink-0 bg-[var(--ui-surface)] border-r border-[var(--ui-border)] py-2 overflow-y-auto overflow-x-hidden"
            >
                <div className={`px-2 pb-2 flex ${collapsed ? 'justify-center' : 'justify-end'}`}>
                    <Button
                        variant="ghost"
                        size="bar"
                        iconOnly
                        onClick={onToggleCollapse}
                        aria-expanded={!collapsed}
                        aria-label={collapsed ? 'Perluas navigasi' : 'Ciutkan navigasi'}
                        title={collapsed ? 'Perluas navigasi (Ctrl+B)' : 'Ciutkan navigasi (Ctrl+B)'}
                    >
                        {collapsed
                            ? <PanelLeftOpen size={16} strokeWidth={1.6} aria-hidden="true" />
                            : <PanelLeftClose size={16} strokeWidth={1.6} aria-hidden="true" />
                        }
                    </Button>
                </div>

                <nav className="flex flex-col gap-3 px-2" aria-label="Navigasi utama">
                    {visibleGroups.map((group) => (
                        <div key={group.label} className="flex flex-col gap-0.5">
                            {!collapsed && (
                                <div className="px-2.5 pb-1 text-[11px] font-medium text-[var(--ui-muted)] select-none">
                                    {group.label}
                                </div>
                            )}
                            {group.items.map((item) => {
                                const Icon = item.icon
                                const isActive = active === item.id
                                const count = itemCount(item.id, counts)
                                const tooltip = count != null && count > 0
                                    ? `${item.label} (${count})`
                                    : item.label
                                return (
                                    <button
                                        key={item.id}
                                        type="button"
                                        title={collapsed ? tooltip : undefined}
                                        aria-label={collapsed ? tooltip : undefined}
                                        aria-current={isActive ? 'page' : undefined}
                                        onClick={() => onChange(item.id)}
                                        className={`flex items-center rounded-lg text-xs font-medium transition-colors h-9 ${
                                            collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5'
                                        } ${
                                            isActive
                                                ? 'bg-[var(--ui-hover)] text-[var(--ui-accent)]'
                                                : 'bg-transparent text-[var(--ui-muted)] hover:bg-[var(--ui-hover)] hover:text-[var(--ui-text)]'
                                        }`}
                                    >
                                        <Icon
                                            size={16}
                                            strokeWidth={1.6}
                                            aria-hidden="true"
                                            className={`shrink-0 ${item.id === 'sync' && syncRunning ? 'animate-spin text-[var(--ui-yellow)]' : ''}`}
                                        />
                                        {!collapsed && (
                                            <>
                                                <span className="truncate">{item.label}</span>
                                                {count != null && count > 0 && (
                                                    <span className="ml-auto num text-[11px] text-[var(--ui-muted)] font-normal">{count}</span>
                                                )}
                                            </>
                                        )}
                                    </button>
                                )
                            })}
                        </div>
                    ))}
                </nav>
            </aside>

            <nav
                aria-label="Navigasi bawah"
                className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-[calc(3.5rem+env(safe-area-inset-bottom))] pb-[env(safe-area-inset-bottom)] bg-[var(--ui-surface)] border-t border-[var(--ui-border)] grid grid-cols-5 items-center gap-1 px-1.5"
            >
                {mobilePrimary.map((item) => {
                    const Icon = item.icon
                    const isActive = active === item.id
                    return (
                        <button
                            key={item.id}
                            type="button"
                            onClick={() => onChange(item.id)}
                            aria-current={isActive ? 'page' : undefined}
                            className={`flex flex-col items-center justify-center min-h-[44px] h-11 rounded-lg text-[11px] font-medium gap-0.5 transition-colors ${
                                isActive
                                    ? 'text-[var(--ui-accent)] bg-[var(--ui-hover)]'
                                    : 'text-[var(--ui-muted)] hover:text-[var(--ui-text)]'
                            }`}
                        >
                            <Icon size={17} strokeWidth={1.6} aria-hidden="true" />
                            <span className="truncate max-w-full px-0.5">{item.mobileLabel}</span>
                        </button>
                    )
                })}
                <button
                    type="button"
                    aria-expanded={menuOpen}
                    aria-haspopup="dialog"
                    onClick={() => setMenuOpen(true)}
                    className={`flex flex-col items-center justify-center min-h-[44px] h-11 rounded-lg text-[11px] font-medium gap-0.5 transition-colors ${
                        isMoreActive || menuOpen
                            ? 'text-[var(--ui-accent)] bg-[var(--ui-hover)]'
                            : 'text-[var(--ui-muted)] hover:text-[var(--ui-text)]'
                    }`}
                >
                    <Menu size={17} strokeWidth={1.6} aria-hidden="true" />
                    <span>Menu</span>
                </button>
            </nav>

            <Sheet
                open={menuOpen}
                onClose={() => setMenuOpen(false)}
                title="Menu"
                subtitle={user ? `${user.webUsername} (${user.mcUsername})` : 'Mode tamu'}
                ariaLabel="Menu navigasi"
            >
                <div className="p-4 space-y-5">
                    <section className="space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge
                                tone={proxyUp === true ? 'success' : proxyUp === false ? 'danger' : 'neutral'}
                                dot={proxyUp != null}
                            >
                                {proxyUp === true ? 'Server Aktif' : proxyUp === false ? 'Server Putus' : 'Server N/A'}
                            </StatusBadge>
                            {isActiveUser && (
                                <StatusBadge
                                    tone={isOnline ? (mcState.busy ? 'warning' : 'success') : mcState.status === 'error' ? 'danger' : 'neutral'}
                                    dot
                                >
                                    {isOnline ? (mcState.busy ? 'Bot Sibuk' : 'Bot Online') : mcState.status === 'connecting' ? 'Menghubungkan...' : 'Bot Offline'}
                                </StatusBadge>
                            )}
                        </div>

                        {isActiveUser && (
                            <div className="flex flex-wrap items-center gap-2">
                                {isOnline ? (
                                    <Button
                                        variant="danger"
                                        size="sm"
                                        disabled={backendOffline}
                                        onClick={() => { setMenuOpen(false); onDisconnect?.() }}
                                        className="flex-1 min-w-[130px]"
                                    >
                                        <PowerOff size={14} strokeWidth={1.6} aria-hidden="true" />
                                        <span>Putuskan Bot</span>
                                    </Button>
                                ) : (
                                    <Button
                                        variant="success"
                                        size="sm"
                                        disabled={backendOffline || isConnecting || cooldownLeft > 0}
                                        onClick={() => { setMenuOpen(false); onConnect?.() }}
                                        className="flex-1 min-w-[130px]"
                                    >
                                        <Power size={14} strokeWidth={1.6} aria-hidden="true" />
                                        <span>{cooldownLeft > 0 ? `Tunggu ${cooldownLeft}d` : isConnecting ? 'Menghubungkan...' : 'Hubungkan Bot'}</span>
                                    </Button>
                                )}
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    disabled={!isOnline || mcState.busy || backendOffline}
                                    onClick={() => { setMenuOpen(false); onRefreshBalance?.() }}
                                >
                                    <RefreshCw size={14} strokeWidth={1.6} aria-hidden="true" />
                                    <span>Cek Saldo</span>
                                </Button>
                            </div>
                        )}
                    </section>

                    {mobileMore.length > 0 && (
                        <section className="space-y-1.5">
                            <div className="text-[11px] font-medium text-[var(--ui-muted)]">Halaman Lain</div>
                            <div className="grid grid-cols-2 gap-2">
                                {mobileMore.map((item) => {
                                    const Icon = item.icon
                                    const isActive = active === item.id
                                    const count = itemCount(item.id, counts)
                                    return (
                                        <button
                                            key={item.id}
                                            type="button"
                                            onClick={() => handleSelect(item.id)}
                                            aria-current={isActive ? 'page' : undefined}
                                            className={`h-11 px-3 rounded-xl border text-xs font-medium flex items-center gap-2 transition-colors ${
                                                isActive
                                                    ? 'bg-[var(--ui-hover)] text-[var(--ui-accent)] border-[var(--ui-accent)]/30'
                                                    : 'bg-[var(--ui-bg)] text-[var(--ui-text)] border-[var(--ui-border)] hover:bg-[var(--ui-hover)]'
                                            }`}
                                        >
                                            <Icon
                                                size={16}
                                                strokeWidth={1.6}
                                                aria-hidden="true"
                                                className={`shrink-0 ${item.id === 'sync' && syncRunning ? 'animate-spin text-[var(--ui-yellow)]' : ''}`}
                                            />
                                            <span className="truncate">{item.label}</span>
                                            {count != null && count > 0 && (
                                                <span className="ml-auto num text-[11px] text-[var(--ui-muted)] font-normal">{count}</span>
                                            )}
                                        </button>
                                    )
                                })}
                            </div>
                        </section>
                    )}

                    <section className="space-y-3 pt-3 border-t border-[var(--ui-border)]">
                        <div className="text-[11px] font-medium text-[var(--ui-muted)]">Tampilan</div>
                        <div className="space-y-1.5">
                            <div className="flex items-center gap-1.5 text-xs text-[var(--ui-text)]">
                                {theme === 'dark'
                                    ? <Moon size={14} strokeWidth={1.6} aria-hidden="true" className="text-[var(--ui-muted)]" />
                                    : <Sun size={14} strokeWidth={1.6} aria-hidden="true" className="text-[var(--ui-muted)]" />
                                }
                                <span>Tema</span>
                            </div>
                            <SegmentedTabs
                                fullWidth
                                ariaLabel="Pilih tema"
                                value={theme}
                                onChange={onThemeChange}
                                items={[
                                    { id: 'dark', label: 'Gelap' },
                                    { id: 'light', label: 'Terang' }
                                ]}
                            />
                        </div>
                        <div className="space-y-1.5">
                            <div className="text-xs text-[var(--ui-text)]">Kerapatan</div>
                            <SegmentedTabs
                                fullWidth
                                ariaLabel="Pilih kerapatan"
                                value={density}
                                onChange={onDensityChange}
                                items={[
                                    { id: 'compact', label: 'Rapat' },
                                    { id: 'comfortable', label: 'Nyaman' }
                                ]}
                            />
                        </div>
                    </section>

                    <section className="pt-3 border-t border-[var(--ui-border)]">
                        {!user ? (
                            <Button
                                variant="primary"
                                size="md"
                                fullWidth
                                onClick={() => { setMenuOpen(false); onOpenAuth?.() }}
                            >
                                <LogIn size={15} strokeWidth={1.7} aria-hidden="true" />
                                <span>Masuk / Daftar</span>
                            </Button>
                        ) : (
                            <Button
                                variant="secondary"
                                size="md"
                                fullWidth
                                onClick={() => { setMenuOpen(false); onLogout?.() }}
                            >
                                <LogOut size={15} strokeWidth={1.6} aria-hidden="true" />
                                <span>Keluar ({user.webUsername})</span>
                            </Button>
                        )}
                    </section>
                </div>
            </Sheet>
        </>
    )
}
