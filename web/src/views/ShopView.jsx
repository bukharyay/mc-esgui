import { Fragment, useCallback, useMemo, useRef, useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Backpack, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, FolderTree, List, RefreshCw, Search, ShoppingCart, SlidersHorizontal } from 'lucide-react'
import { fetchJson } from '../api.js'
import { DataTable } from '../components/DataTable.jsx'
import { Inspector } from '../components/Inspector.jsx'
import { ItemIcon } from '../components/ItemIcon.jsx'
import { ShopCartDrawer } from '../components/ShopCartDrawer.jsx'
import { getShopGroupIconId } from '../itemIcon.js'
import { groupShopByPath, sortLocally } from '../shopGroup.js'
import { SplitHandle } from '../components/SplitHandle.jsx'
import { Sparkline } from '../components/Sparkline.jsx'
import { SyncButton } from '../components/SyncButton.jsx'
import { SyncedBadge } from '../components/SyncedBadge.jsx'
import { Button, StatusBadge } from '../components/ui/index.js'
import { UI_DEFAULTS, UI_LIMITS, loadViewState, saveViewState } from '../uiPrefs.js'
import { fmtDateTime, fmtMoney, fmtNum, fmtPct, fmtSignedMoney } from '../format.js'

const FILTERS = ['all', 'buyable', 'sellable']
const DELTA_FILTERS = ['up', 'down', 'new']
const SHOP_VIEW_DEFAULTS = {
    grouped: true,
    expandedPaths: null,
    collapsedSubPaths: [],
    filter: 'all',
    deltaFilters: [],
    sort: { key: null, dir: 'asc' }
}

function readStoredCart(scope) {
    try {
        const raw = localStorage.getItem(`mc_esgui_cart_${scope}`)
        if (!raw) return { buy: [], sell: [] }
        const parsed = JSON.parse(raw)
        return {
            buy: Array.isArray(parsed?.buy) ? parsed.buy : [],
            sell: Array.isArray(parsed?.sell) ? parsed.sell : []
        }
    } catch (_) {
        return { buy: [], sell: [] }
    }
}

export function ShopView({ data, inspectorPane, syncProps, user = null, onToast = null, shopCheckedAt = null }) {
    const cartScope = user?.id || 'guest'
    const [carts, setCarts] = useState(() => readStoredCart(cartScope))
    const [cartOpen, setCartOpen] = useState(false)
    const [cartTab, setCartTab] = useState('buy')
    const [bridgeStatus, setBridgeStatus] = useState({ enabled: false, online: false, player: null })
    const sectionIcons = data?.sections && typeof data.sections === 'object' ? data.sections : null
    const initial = useMemo(() => loadViewState('shop', SHOP_VIEW_DEFAULTS), [])
    const [query, setQuery] = useState('')
    const [filter, setFilter] = useState(
        FILTERS.includes(initial.filter) ? initial.filter : 'all'
    )
    const [deltaFilters, setDeltaFilters] = useState(() => new Set(
        Array.isArray(initial.deltaFilters)
            ? initial.deltaFilters.filter((d) => DELTA_FILTERS.includes(d))
            : []
    ))
    const [grouped, setGrouped] = useState(
        typeof initial.grouped === 'boolean' ? initial.grouped : true
    )
    const [expandedPaths, setExpandedPaths] = useState(() => (
        Array.isArray(initial.expandedPaths) ? new Set(initial.expandedPaths) : null
    ))
    const [collapsedSubPaths, setCollapsedSubPaths] = useState(() => (
        Array.isArray(initial.collapsedSubPaths) ? new Set(initial.collapsedSubPaths) : new Set()
    ))
    const [searchOverrides, setSearchOverrides] = useState(() => new Map())
    const [filterOpen, setFilterOpen] = useState(false)
    const [filterPos, setFilterPos] = useState({ top: 96, left: 12 })
    const filterBtnRef = useRef(null)
    const filterPanelRef = useRef(null)
    const [sort, setSort] = useState(() => (
        initial.sort && typeof initial.sort === 'object' && !Array.isArray(initial.sort)
            ? { key: initial.sort.key ?? null, dir: initial.sort.dir === 'desc' ? 'desc' : 'asc' }
            : { key: null, dir: 'asc' }
    ))

    useEffect(() => {
        if (!filterOpen) return
        const updatePos = () => {
            const rect = filterBtnRef.current?.getBoundingClientRect()
            if (!rect) return
            const left = Math.max(8, Math.min(window.innerWidth - 264, rect.left))
            setFilterPos({ top: rect.bottom + 6, left })
        }
        updatePos()
        const onKey = (ev) => {
            if (ev.key === 'Escape') {
                setFilterOpen(false)
                filterBtnRef.current?.focus?.()
            }
        }
        const onPointer = (ev) => {
            if (filterBtnRef.current?.contains(ev.target)) return
            if (filterPanelRef.current?.contains(ev.target)) return
            setFilterOpen(false)
        }
        window.addEventListener('keydown', onKey)
        window.addEventListener('pointerdown', onPointer)
        window.addEventListener('resize', updatePos)
        return () => {
            window.removeEventListener('keydown', onKey)
            window.removeEventListener('pointerdown', onPointer)
            window.removeEventListener('resize', updatePos)
        }
    }, [filterOpen])

    useEffect(() => {
        setCarts(readStoredCart(cartScope))
    }, [cartScope])

    useEffect(() => {
        try {
            localStorage.setItem(`mc_esgui_cart_${cartScope}`, JSON.stringify(carts))
        } catch (_) {}
    }, [cartScope, carts])

    const refreshBridge = useCallback(async () => {
        try {
            const st = await fetchJson('/api/bridge/status')
            setBridgeStatus(st || { enabled: false, online: false, player: null })
        } catch (_) {
            setBridgeStatus({ enabled: false, online: false, player: null })
        }
    }, [])

    useEffect(() => {
        void refreshBridge()
    }, [refreshBridge, cartScope])

    const handleAddToCart = (item, side, addQty) => {
        const unitPrice = side === 'buy' ? item.buy_unit : item.sell_unit
        if (unitPrice == null || !Number.isFinite(unitPrice)) return
        const stackSize = Number.isFinite(item.stackSize) && item.stackSize >= 1 ? item.stackSize : 64
        const cartKey = `${item.path || ''}|${item.id}|${item.displayName || item.id}`
        setCarts((prev) => {
            const list = prev[side] || []
            const existing = list.find((e) => e.cartKey === cartKey)
            let nextList
            if (existing) {
                nextList = list.map((e) => (
                    e.cartKey === cartKey
                        ? { ...e, qty: Math.min(2304, Math.max(1, e.qty + addQty)), unitPrice }
                        : e
                ))
            } else {
                if (list.length >= 54) {
                    onToast?.('Cart limit reached (54 lines)', 'error')
                    return prev
                }
                nextList = [...list, {
                    cartKey,
                    id: item.id,
                    displayName: item.displayName || item.id,
                    shopPath: item.path || '',
                    stackSize,
                    unitPrice,
                    qty: Math.min(2304, Math.max(1, addQty))
                }]
            }
            return { ...prev, [side]: nextList }
        })
        onToast?.(`Added ${addQty}x ${item.displayName || item.id} to ${side.toUpperCase()} cart`, 'success')
    }

    const handleUpdateCart = (side, nextItems) => {
        setCarts((prev) => ({ ...prev, [side]: nextItems }))
    }

    const handleClearCart = (side) => {
        setCarts((prev) => ({ ...prev, [side]: [] }))
    }

    const totalCartLines = (carts.buy?.length || 0) + (carts.sell?.length || 0)
    const [selectedKey, setSelectedKey] = useState(null)
    const [historyState, setHistoryState] = useState({ status: 'idle', points: [] })
    const searchRef = useRef(null)
    const histCacheRef = useRef(new Map())
    const histBaseRef = useRef(data?.historyCapturedAt ?? null)
    const histSeqRef = useRef(0)

    useEffect(() => {
        saveViewState('shop', {
            grouped,
            expandedPaths: expandedPaths == null ? null : Array.from(expandedPaths),
            collapsedSubPaths: Array.from(collapsedSubPaths),
            filter,
            deltaFilters: Array.from(deltaFilters),
            sort
        })
    }, [grouped, expandedPaths, collapsedSubPaths, filter, deltaFilters, sort])

    useEffect(() => {
        if (!query.trim() && searchOverrides.size > 0) {
            setSearchOverrides(new Map())
        }
    }, [query, searchOverrides.size])

    const toggleDeltaFilter = (df) => {
        setDeltaFilters((prev) => {
            const next = new Set(prev)
            if (next.has(df)) next.delete(df)
            else next.add(df)
            return next
        })
    }

    const deltaFilterKey = Array.from(deltaFilters).sort().join(',')

    useEffect(() => {
        const onKey = (ev) => {
            const target = ev.target
            const tag = String(target?.tagName || '').toLowerCase()
            if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable || ev.ctrlKey || ev.metaKey || ev.altKey) return
            if (ev.key === '/') {
                ev.preventDefault()
                searchRef.current?.focus()
            }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [])

    const items = data?.items || []
    const rows = useMemo(() => {
        const q = query.trim().toLowerCase()
        const filtered = items.filter((it) => {
            if (filter === 'buyable' && !it.buyable) return false
            if (filter === 'sellable' && !it.sellable) return false
            if (deltaFilters.size > 0) {
                const isNew = Boolean(it.is_new)
                const isUp = !isNew && typeof it.sell_delta === 'number' && it.sell_delta > 0
                const isDown = !isNew && typeof it.sell_delta === 'number' && it.sell_delta < 0
                const matchedDelta = (deltaFilters.has('up') && isUp)
                    || (deltaFilters.has('down') && isDown)
                    || (deltaFilters.has('new') && isNew)
                if (!matchedDelta) return false
            }
            if (!q) return true
            return String(it.displayName || '').toLowerCase().includes(q)
                || String(it.id || '').toLowerCase().includes(q)
                || String(it.path || '').toLowerCase().includes(q)
        })
        return sortLocally(filtered, sort)
    }, [items, query, filter, deltaFilters, sort])

    const pathGroups = useMemo(
        () => (grouped ? groupShopByPath(rows, sort) : []),
        [grouped, rows, sort]
    )

    const isSearching = Boolean(query.trim())

    const effectiveExpanded = useMemo(() => {
        if (isSearching) {
            const set = new Set()
            for (const g of pathGroups) {
                const open = searchOverrides.has(g.path) ? searchOverrides.get(g.path) : true
                if (open) set.add(g.path)
            }
            return set
        }
        if (expandedPaths != null) return expandedPaths
        return pathGroups.length > 0 ? new Set([pathGroups[0].path]) : new Set()
    }, [isSearching, searchOverrides, expandedPaths, pathGroups])

    const togglePathGroup = (p) => {
        if (isSearching) {
            setSearchOverrides((prev) => {
                const next = new Map(prev)
                const cur = next.has(p) ? next.get(p) : true
                next.set(p, !cur)
                return next
            })
            return
        }
        const next = new Set(effectiveExpanded)
        if (next.has(p)) next.delete(p)
        else next.add(p)
        setExpandedPaths(next)
    }

    const toggleSubGroup = (subKey) => {
        if (isSearching) {
            setSearchOverrides((prev) => {
                const next = new Map(prev)
                const cur = next.has(subKey) ? next.get(subKey) : true
                next.set(subKey, !cur)
                return next
            })
            return
        }
        const next = new Set(collapsedSubPaths)
        if (next.has(subKey)) next.delete(subKey)
        else next.add(subKey)
        setCollapsedSubPaths(next)
    }

    const isSubOpen = (subKey) => {
        if (isSearching) return searchOverrides.has(subKey) ? searchOverrides.get(subKey) : true
        return !collapsedSubPaths.has(subKey)
    }

    const allExpanded = pathGroups.length > 0 && pathGroups.every((g) => effectiveExpanded.has(g.path))
    const handleToggleAllGroups = () => {
        if (isSearching) {
            const next = new Map()
            for (const g of pathGroups) {
                next.set(g.path, !allExpanded)
                for (const sg of g.subGroups) next.set(sg.key, !allExpanded)
            }
            setSearchOverrides(next)
            return
        }
        if (allExpanded) setExpandedPaths(new Set())
        else {
            setExpandedPaths(new Set(pathGroups.map((g) => g.path)))
            setCollapsedSubPaths(new Set())
        }
    }

    const selected = useMemo(
        () => rows.find((r, i) => (r.key || `${r.id}-${i}`) === selectedKey) || null,
        [rows, selectedKey]
    )

    useEffect(() => {
        inspectorPane?.onOpenChange?.(Boolean(selected))
    }, [selected, inspectorPane?.onOpenChange])

    useEffect(() => {
        const nextBase = data?.historyCapturedAt ?? null
        if (histBaseRef.current !== nextBase) {
            histBaseRef.current = nextBase
            histCacheRef.current.clear()
        }
    }, [data?.historyCapturedAt])

    useEffect(() => {
        const key = selected?.key
        if (!key) {
            histSeqRef.current += 1
            setHistoryState({ status: 'idle', points: [] })
            return undefined
        }

        const cached = histCacheRef.current.get(key)
        if (cached) {
            histSeqRef.current += 1
            setHistoryState({ status: 'ok', points: cached })
            return undefined
        }

        const seq = ++histSeqRef.current
        const controller = new AbortController()
        setHistoryState({ status: 'loading', points: [] })

        fetch(`/api/shop/history?key=${encodeURIComponent(key)}`, { signal: controller.signal })
            .then((res) => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`)
                return res.json()
            })
            .then((payload) => {
                if (controller.signal.aborted || seq !== histSeqRef.current) return
                const pts = Array.isArray(payload?.points) ? payload.points : []
                histCacheRef.current.set(key, pts)
                setHistoryState({ status: 'ok', points: pts })
            })
            .catch((err) => {
                if (err?.name === 'AbortError' || controller.signal.aborted || seq !== histSeqRef.current) return
                setHistoryState({ status: 'error', points: [] })
            })

        return () => {
            controller.abort()
        }
    }, [selected?.key, data?.historyCapturedAt])

    const handleGroupSort = (key, defaultDir = 'asc') => {
        if (sort.key === key) {
            setSort({ key, dir: sort.dir === 'asc' ? 'desc' : 'asc' })
        } else {
            setSort({ key, dir: defaultDir })
        }
    }

    const sortIcon = (key) => {
        if (sort.key !== key) return null
        return sort.dir === 'asc'
            ? <ArrowUp size={11} strokeWidth={1.5} className="text-[var(--ui-accent)]" />
            : <ArrowDown size={11} strokeWidth={1.5} className="text-[var(--ui-accent)]" />
    }

    const renderDeltaCell = (r) => {
        if (r.is_new) {
            return <StatusBadge tone="success" numeric>Baru</StatusBadge>
        }
        if (r.sell_pct == null) return <span className="text-[var(--ui-muted)]">-</span>
        const cls = r.sell_pct > 0 ? 'text-[var(--ui-green)]' : r.sell_pct < 0 ? 'text-[var(--ui-red)]' : 'text-[var(--ui-muted)]'
        return <span className={cls}>{fmtPct(r.sell_pct)}</span>
    }

    const columns = [
        {
            key: 'displayName',
            label: 'Item',
            sortKey: 'displayName',
            defaultDir: 'asc',
            render: (r) => (
                <span className="inline-flex items-center gap-1.5 text-[var(--ui-text)]">
                    <ItemIcon id={r.id} size={16} />
                    <span>{r.displayName || r.id}</span>
                </span>
            )
        },
        { key: 'id', label: 'ID', sortKey: 'id', defaultDir: 'asc', render: (r) => <span className="num text-[var(--ui-muted)]">{r.id}</span> },
        { key: 'path', label: 'Path', sortKey: 'path', defaultDir: 'asc', className: 'hidden lg:table-cell', render: (r) => <span className="text-[var(--ui-muted)]">{r.path}</span> },
        { key: 'buy_unit', label: 'Buy/u', sortKey: 'buy_unit', defaultDir: 'asc', align: 'right', render: (r) => fmtMoney(r.buy_unit) },
        { key: 'sell_unit', label: 'Sell/u', sortKey: 'sell_unit', defaultDir: 'desc', align: 'right', render: (r) => fmtMoney(r.sell_unit) },
        { key: 'sell_to_buy_ratio', label: 'Ratio', sortKey: 'sell_to_buy_ratio', defaultDir: 'desc', align: 'right', className: 'hidden sm:table-cell', render: (r) => r.sell_to_buy_ratio != null ? fmtNum(r.sell_to_buy_ratio, 3) : '-' },
        { key: 'sell_pct', label: 'dSell%', sortKey: 'sell_pct', defaultDir: 'desc', align: 'right', render: renderDeltaCell }
    ]

    const buyDeltaCls = selected?.is_new
        ? 'text-[var(--ui-green)]'
        : selected?.buy_delta > 0
            ? 'text-[var(--ui-red)]'
            : selected?.buy_delta < 0
                ? 'text-[var(--ui-green)]'
                : 'text-[var(--ui-muted)]'

    return (
        <div className="flex flex-1 min-h-0 overflow-hidden">
            <div className="flex flex-col flex-1 min-w-0 min-h-0">
                <div
                    className="shrink-0 px-3 bg-[var(--ui-surface)] border-b border-[var(--ui-border)] flex items-center justify-between gap-2"
                    style={{ height: 'var(--ui-subbar-h)', minHeight: 'var(--ui-subbar-h)' }}
                >
                    <div className="flex items-center gap-1.5 flex-1 min-w-0">
                        <label className="h-8 flex-1 min-w-[96px] max-w-[240px] bg-[var(--ui-bg)] border border-[var(--ui-border)] rounded-lg flex items-center gap-1.5 px-2.5 focus-within:border-[var(--ui-accent)] focus-within:outline-2 focus-within:outline-[var(--ui-accent)] focus-within:-outline-offset-1">
                            <Search size={14} strokeWidth={1.6} aria-hidden="true" className="text-[var(--ui-muted)] shrink-0" />
                            <input
                                ref={searchRef}
                                type="text"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder="Cari item..."
                                aria-label="Cari item Shop"
                                className="grow min-w-0 bg-transparent text-xs text-[var(--ui-text)] placeholder:text-[var(--ui-muted)] focus:outline-none"
                            />
                        </label>

                        {(() => {
                            const activeFilterCount = (filter !== 'all' ? 1 : 0) + deltaFilters.size
                            return (
                                <Button
                                    ref={filterBtnRef}
                                    variant="ghost"
                                    size="bar"
                                    aria-label="Filter Shop"
                                    aria-expanded={filterOpen}
                                    aria-haspopup="dialog"
                                    onClick={() => setFilterOpen((v) => !v)}
                                    title="Filter & tren harga"
                                    className={`shrink-0 ${
                                        activeFilterCount > 0 || filterOpen
                                            ? 'bg-[var(--ui-accent)]/12 text-[var(--ui-accent)]'
                                            : ''
                                    }`}
                                >
                                    <SlidersHorizontal size={15} strokeWidth={1.6} aria-hidden="true" />
                                    {activeFilterCount > 0 && (
                                        <span className="num text-[11px] font-semibold">{activeFilterCount}</span>
                                    )}
                                </Button>
                            )
                        })()}
                    </div>

                    <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                        <Button
                            variant="ghost"
                            size="bar"
                            iconOnly
                            aria-label={grouped ? 'Ubah ke tampilan datar' : 'Kelompokkan per kategori'}
                            aria-pressed={grouped}
                            onClick={() => setGrouped((g) => !g)}
                            title={grouped ? 'Grup: Kategori (klik untuk Datar)' : 'Grup: Datar (klik untuk Kategori)'}
                            className={`shrink-0 ${grouped ? 'text-[var(--ui-accent)] bg-[var(--ui-hover)]' : ''}`}
                        >
                            {grouped
                                ? <FolderTree size={15} strokeWidth={1.6} aria-hidden="true" />
                                : <List size={15} strokeWidth={1.6} aria-hidden="true" />
                            }
                        </Button>

                        {grouped && pathGroups.length > 0 && (
                            <Button
                                variant="ghost"
                                size="bar"
                                iconOnly
                                aria-label={allExpanded ? 'Tutup semua grup' : 'Buka semua grup'}
                                title={allExpanded ? 'Tutup semua grup' : 'Buka semua grup'}
                                onClick={handleToggleAllGroups}
                                className="hidden sm:inline-flex shrink-0"
                            >
                                {allExpanded
                                    ? <ChevronsDownUp size={15} strokeWidth={1.6} aria-hidden="true" />
                                    : <ChevronsUpDown size={15} strokeWidth={1.6} aria-hidden="true" />
                                }
                            </Button>
                        )}

                        <Button
                            variant="ghost"
                            size="bar"
                            iconOnly
                            aria-label="Buka tas inventory"
                            title="Tas"
                            onClick={() => { setCartTab('bag'); setCartOpen(true) }}
                            className="shrink-0"
                        >
                            <Backpack size={15} strokeWidth={1.6} aria-hidden="true" />
                        </Button>

                        <Button
                            variant="ghost"
                            size="bar"
                            aria-label={`Buka keranjang (${totalCartLines} item)`}
                            title="Keranjang"
                            onClick={() => { setCartTab('buy'); setCartOpen(true) }}
                            className={`relative shrink-0 px-2 ${
                                totalCartLines > 0
                                    ? 'text-[var(--ui-accent)] bg-[var(--ui-accent)]/12'
                                    : ''
                            }`}
                        >
                            <ShoppingCart size={15} strokeWidth={1.6} aria-hidden="true" />
                            {totalCartLines > 0 && <span className="num text-[11px] font-semibold">{totalCartLines}</span>}
                        </Button>

                        <span className="hidden lg:inline-flex items-center gap-2 pl-2 ml-1 border-l border-[var(--ui-border)] text-[11px] num text-[var(--ui-muted)] shrink-0 whitespace-nowrap">
                            <span>{rows.length} item</span>
                            <SyncedBadge iso={data?.lastSyncedAt || data?.historyCapturedAt} checkedIso={shopCheckedAt} label="Shop diperbarui" />
                        </span>

                        {syncProps && (() => {
                            const allowed = syncProps.canSync ?? syncProps.isOnline
                            const runningShop = Boolean(syncProps.syncRunning && syncProps.syncKind === 'shop')
                            const disabled = !allowed || syncProps.syncRunning || syncProps.backendOffline
                            return (
                                <Button
                                    variant="ghost"
                                    size="bar"
                                    iconOnly
                                    aria-label="Sinkronkan Shop"
                                    title={runningShop ? 'Menyinkronkan Shop...' : !allowed ? 'Hubungkan bot untuk sinkron' : (syncProps.bridgeReady && !syncProps.isOnline ? 'Sinkronkan Shop via Bridge' : 'Sinkronkan Shop')}
                                    disabled={disabled}
                                    onClick={() => syncProps.onSync?.('shop')}
                                    className={`shrink-0 ${runningShop ? 'text-[var(--ui-yellow)] bg-[var(--ui-yellow)]/12' : ''}`}
                                >
                                    <RefreshCw size={15} strokeWidth={1.6} aria-hidden="true" className={runningShop ? 'animate-spin' : ''} />
                                </Button>
                            )
                        })()}
                    </div>
                </div>

                {filterOpen && (
                    <div
                        ref={filterPanelRef}
                        role="dialog"
                        aria-label="Filter Shop"
                        style={{ top: `${filterPos.top}px`, left: `${filterPos.left}px` }}
                        className="fixed z-50 w-64 rounded-xl border border-[var(--ui-border)] bg-[var(--ui-surface)] shadow-lg p-3 space-y-3 text-xs"
                    >
                        <div className="flex items-center justify-between">
                            <span className="font-semibold text-[var(--ui-text)]">Filter Shop</span>
                            {(filter !== 'all' || deltaFilters.size > 0) && (
                                <button
                                    type="button"
                                    onClick={() => { setFilter('all'); setDeltaFilters(new Set()) }}
                                    className="text-[11px] text-[var(--ui-accent)] hover:underline"
                                >
                                    Reset
                                </button>
                            )}
                        </div>
                        <div className="space-y-1.5">
                            <div className="text-[11px] text-[var(--ui-muted)]">Tipe Item</div>
                            <div className="grid grid-cols-3 gap-1">
                                {FILTERS.map((f) => {
                                    const label = f === 'all' ? 'Semua' : f === 'buyable' ? 'Beli' : 'Jual'
                                    return (
                                        <button
                                            key={f}
                                            type="button"
                                            onClick={() => setFilter(f)}
                                            className={`h-8 rounded-lg border text-xs font-medium transition-colors ${
                                                filter === f
                                                    ? 'bg-[var(--ui-hover)] text-[var(--ui-accent)] border-[var(--ui-accent)]/35'
                                                    : 'bg-[var(--ui-bg)] text-[var(--ui-muted)] border-[var(--ui-border)] hover:text-[var(--ui-text)]'
                                            }`}
                                        >
                                            {label}
                                        </button>
                                    )
                                })}
                            </div>
                        </div>
                        <div className="space-y-1.5">
                            <div className="text-[11px] text-[var(--ui-muted)]">Perubahan Harga</div>
                            <div className="grid grid-cols-2 gap-1">
                                <button
                                    type="button"
                                    onClick={() => setDeltaFilters(new Set())}
                                    className={`h-8 rounded-lg border text-xs font-medium transition-colors ${
                                        deltaFilters.size === 0
                                            ? 'bg-[var(--ui-hover)] text-[var(--ui-accent)] border-[var(--ui-accent)]/35'
                                            : 'bg-[var(--ui-bg)] text-[var(--ui-muted)] border-[var(--ui-border)] hover:text-[var(--ui-text)]'
                                    }`}
                                >
                                    Semua
                                </button>
                                {DELTA_FILTERS.map((df) => {
                                    const active = deltaFilters.has(df)
                                    const dfLabel = df === 'up' ? 'Naik' : df === 'down' ? 'Turun' : 'Baru'
                                    const activeCls = df === 'up' || df === 'new'
                                        ? 'bg-[var(--ui-green)]/12 text-[var(--ui-green)] border-[var(--ui-green)]/35'
                                        : 'bg-[var(--ui-red)]/12 text-[var(--ui-red)] border-[var(--ui-red)]/35'
                                    return (
                                        <button
                                            key={df}
                                            type="button"
                                            onClick={() => toggleDeltaFilter(df)}
                                            aria-pressed={active}
                                            className={`h-8 rounded-lg border text-xs font-medium transition-colors ${
                                                active
                                                    ? activeCls
                                                    : 'bg-[var(--ui-bg)] text-[var(--ui-muted)] border-[var(--ui-border)] hover:text-[var(--ui-text)]'
                                            }`}
                                        >
                                            {dfLabel}
                                        </button>
                                    )
                                })}
                            </div>
                        </div>
                        <div className="pt-2 border-t border-[var(--ui-border)] flex items-center justify-between text-[11px] text-[var(--ui-muted)]">
                            <span className="num">{grouped ? `${pathGroups.length} grup / ${rows.length} item` : `${rows.length} item`}</span>
                            <SyncedBadge iso={data?.lastSyncedAt || data?.historyCapturedAt} checkedIso={shopCheckedAt} label="Shop diperbarui" />
                        </div>
                    </div>
                )}

                {grouped ? (
                    <div className="flex-1 min-h-0 overflow-auto">
                        <table
                            className="table table-xs table-pin-rows w-full border-collapse"
                            style={{ fontSize: 'var(--ui-font-table)' }}
                        >
                            <thead>
                                <tr style={{ height: 'var(--ui-head-h)' }}>
                                    <th
                                        style={{ padding: '0 var(--ui-cell-px)', height: 'var(--ui-head-h)' }}
                                        onClick={() => handleGroupSort('displayName', 'asc')}
                                        className="text-[11px] leading-none align-middle text-left whitespace-nowrap cursor-pointer select-none hover:text-[var(--ui-text)]"
                                    >
                                        <span className="inline-flex items-center gap-1">Path / Item {sortIcon('displayName')}</span>
                                    </th>
                                    <th
                                        style={{ padding: '0 var(--ui-cell-px)', height: 'var(--ui-head-h)' }}
                                        onClick={() => handleGroupSort('id', 'asc')}
                                        className="text-[11px] leading-none align-middle text-left whitespace-nowrap cursor-pointer select-none hover:text-[var(--ui-text)]"
                                    >
                                        <span className="inline-flex items-center gap-1">ID {sortIcon('id')}</span>
                                    </th>
                                    <th
                                        style={{ padding: '0 var(--ui-cell-px)', height: 'var(--ui-head-h)' }}
                                        onClick={() => handleGroupSort('buy_unit', 'asc')}
                                        className="text-[11px] leading-none align-middle text-right whitespace-nowrap cursor-pointer select-none hover:text-[var(--ui-text)]"
                                    >
                                        <span className="inline-flex items-center justify-end gap-1 w-full">Buy/u {sortIcon('buy_unit')}</span>
                                    </th>
                                    <th
                                        style={{ padding: '0 var(--ui-cell-px)', height: 'var(--ui-head-h)' }}
                                        onClick={() => handleGroupSort('sell_unit', 'desc')}
                                        className="text-[11px] leading-none align-middle text-right whitespace-nowrap cursor-pointer select-none hover:text-[var(--ui-text)]"
                                    >
                                        <span className="inline-flex items-center justify-end gap-1 w-full">Sell/u {sortIcon('sell_unit')}</span>
                                    </th>
                                    <th
                                        style={{ padding: '0 var(--ui-cell-px)', height: 'var(--ui-head-h)' }}
                                        onClick={() => handleGroupSort('sell_to_buy_ratio', 'desc')}
                                        className="hidden sm:table-cell text-[11px] leading-none align-middle text-right whitespace-nowrap cursor-pointer select-none hover:text-[var(--ui-text)]"
                                    >
                                        <span className="inline-flex items-center justify-end gap-1 w-full">Ratio {sortIcon('sell_to_buy_ratio')}</span>
                                    </th>
                                    <th
                                        style={{ padding: '0 var(--ui-cell-px)', height: 'var(--ui-head-h)' }}
                                        onClick={() => handleGroupSort('sell_pct', 'desc')}
                                        className="text-[11px] leading-none align-middle text-right whitespace-nowrap cursor-pointer select-none hover:text-[var(--ui-text)]"
                                    >
                                        <span className="inline-flex items-center justify-end gap-1 w-full">dSell% {sortIcon('sell_pct')}</span>
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {pathGroups.length === 0 ? (
                                    <tr>
                                        <td colSpan={6} className="text-center text-xs text-[var(--ui-muted)] py-8">
                                            Tidak ada item Shop yang cocok.
                                        </td>
                                    </tr>
                                ) : pathGroups.map((group) => {
                                    const isOpen = effectiveExpanded.has(group.path)
                                    return (
                                        <Fragment key={group.path}>
                                            <tr
                                                onClick={() => togglePathGroup(group.path)}
                                                onKeyDown={(ev) => {
                                                    if (ev.key === 'Enter' || ev.key === ' ') {
                                                        ev.preventDefault()
                                                        togglePathGroup(group.path)
                                                    }
                                                }}
                                                tabIndex={0}
                                                aria-expanded={isOpen}
                                                style={{ height: 'var(--ui-row-h)' }}
                                                className="cursor-pointer bg-[var(--ui-surface)]/80 hover:!bg-[var(--ui-hover)] border-l-2 border-l-transparent select-none"
                                            >
                                                <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="whitespace-nowrap">
                                                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ui-text)]">
                                                        {isOpen
                                                            ? <ChevronDown size={14} strokeWidth={1.5} className="text-[var(--ui-muted)]" />
                                                            : <ChevronRight size={14} strokeWidth={1.5} className="text-[var(--ui-muted)]" />
                                                        }
                                                        <ItemIcon id={getShopGroupIconId(group.root, sectionIcons)} size={16} />
                                                        <span className="num">{group.path}</span>
                                                    </span>
                                                </td>
                                                <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="num text-[11px] text-[var(--ui-muted)] whitespace-nowrap">
                                                    {group.items.length} items{group.subGroups.length > 0 ? ` (${group.subGroups.length} sub)` : ''}
                                                </td>
                                                <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num text-[11px] text-[var(--ui-muted)] whitespace-nowrap">
                                                    {group.buyableCount} buy
                                                </td>
                                                <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num text-[11px] text-[var(--ui-muted)] whitespace-nowrap">
                                                    max {fmtMoney(group.maxSell)}
                                                </td>
                                                <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="hidden sm:table-cell text-right num text-[var(--ui-muted)] whitespace-nowrap">
                                                    -
                                                </td>
                                                <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num whitespace-nowrap">
                                                    {group.newCount > 0 ? (
                                                        <StatusBadge tone="success" numeric>
                                                            {group.newCount} Baru
                                                        </StatusBadge>
                                                    ) : <span className="text-[var(--ui-muted)]">-</span>}
                                                </td>
                                            </tr>
                                            {isOpen && group.directItems.map((r, i) => {
                                                const key = r.key || `${r.id}-${i}`
                                                const isSelected = key === selectedKey
                                                return (
                                                    <tr
                                                        key={key}
                                                        onClick={() => setSelectedKey(key)}
                                                        aria-selected={isSelected}
                                                        style={{ height: 'var(--ui-row-h)' }}
                                                        className={`cursor-pointer transition-colors ${
                                                            isSelected
                                                                ? '!bg-[var(--ui-hover)] border-l-2 border-l-[var(--ui-accent)]'
                                                                : 'border-l-2 border-l-transparent'
                                                        }`}
                                                    >
                                                        <td
                                                            style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)', paddingLeft: '32px' }}
                                                            className="text-[var(--ui-text)] whitespace-nowrap"
                                                        >
                                                            <span className="inline-flex items-center gap-1.5">
                                                                <ItemIcon id={r.id} size={16} />
                                                                <span>{r.displayName || r.id}</span>
                                                            </span>
                                                        </td>
                                                        <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="num text-[var(--ui-muted)] whitespace-nowrap">
                                                            {r.id}
                                                        </td>
                                                        <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num whitespace-nowrap">
                                                            {fmtMoney(r.buy_unit)}
                                                        </td>
                                                        <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num whitespace-nowrap">
                                                            {fmtMoney(r.sell_unit)}
                                                        </td>
                                                        <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="hidden sm:table-cell text-right num whitespace-nowrap">
                                                            {r.sell_to_buy_ratio != null ? fmtNum(r.sell_to_buy_ratio, 3) : '-'}
                                                        </td>
                                                        <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num whitespace-nowrap">
                                                            {renderDeltaCell(r)}
                                                        </td>
                                                    </tr>
                                                )
                                            })}
                                            {isOpen && group.subGroups.map((sg) => {
                                                const subOpen = isSubOpen(sg.key)
                                                return (
                                                    <Fragment key={sg.key}>
                                                        <tr
                                                            onClick={() => toggleSubGroup(sg.key)}
                                                            onKeyDown={(ev) => {
                                                                if (ev.key === 'Enter' || ev.key === ' ') {
                                                                    ev.preventDefault()
                                                                    toggleSubGroup(sg.key)
                                                                }
                                                            }}
                                                            tabIndex={0}
                                                            aria-expanded={subOpen}
                                                            style={{ height: 'var(--ui-row-h)' }}
                                                            className="cursor-pointer bg-[var(--ui-bg)]/60 hover:!bg-[var(--ui-hover)] border-l-2 border-l-[var(--ui-accent)]/30 select-none"
                                                        >
                                                            <td
                                                                style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)', paddingLeft: '24px' }}
                                                                className="whitespace-nowrap"
                                                            >
                                                                <span className="inline-flex items-center gap-1.5">
                                                                    {subOpen
                                                                        ? <ChevronDown size={12} strokeWidth={1.5} className="text-[var(--ui-muted)]" />
                                                                        : <ChevronRight size={12} strokeWidth={1.5} className="text-[var(--ui-muted)]" />
                                                                    }
                                                                    <ItemIcon id={getShopGroupIconId(sg.segment.split('/')[0], sectionIcons)} size={14} />
                                                                    <span className="num text-[11px] font-medium text-[var(--ui-accent)]">{sg.segment}</span>
                                                                </span>
                                                            </td>
                                                            <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="num text-[11px] text-[var(--ui-muted)] whitespace-nowrap">
                                                                {sg.items.length} item
                                                            </td>
                                                            <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num text-[11px] text-[var(--ui-muted)] whitespace-nowrap">
                                                                {sg.buyableCount} beli
                                                            </td>
                                                            <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num text-[11px] text-[var(--ui-muted)] whitespace-nowrap">
                                                                max {fmtMoney(sg.maxSell)}
                                                            </td>
                                                            <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="hidden sm:table-cell text-right num text-[11px] text-[var(--ui-muted)] whitespace-nowrap">
                                                                -
                                                            </td>
                                                            <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num whitespace-nowrap">
                                                                {sg.newCount > 0 ? (
                                                                    <StatusBadge tone="success" numeric>
                                                                        {sg.newCount} Baru
                                                                    </StatusBadge>
                                                                ) : <span className="text-[var(--ui-muted)]">-</span>}
                                                            </td>
                                                        </tr>
                                                        {subOpen && sg.items.map((r, i) => {
                                                            const key = r.key || `${r.id}-${i}`
                                                            const isSelected = key === selectedKey
                                                            return (
                                                                <tr
                                                                    key={key}
                                                                    onClick={() => setSelectedKey(key)}
                                                                    aria-selected={isSelected}
                                                                    style={{ height: 'var(--ui-row-h)' }}
                                                                    className={`cursor-pointer transition-colors ${
                                                                        isSelected
                                                                            ? '!bg-[var(--ui-hover)] border-l-2 border-l-[var(--ui-accent)]'
                                                                            : 'border-l-2 border-l-transparent'
                                                                    }`}
                                                                >
                                                                    <td
                                                                        style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)', paddingLeft: '48px' }}
                                                                        className="text-[var(--ui-text)] whitespace-nowrap"
                                                                    >
                                                                        <span className="inline-flex items-center gap-1.5">
                                                                            <ItemIcon id={r.id} size={16} />
                                                                            <span>{r.displayName || r.id}</span>
                                                                        </span>
                                                                    </td>
                                                                    <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="num text-[var(--ui-muted)] whitespace-nowrap">
                                                                        {r.id}
                                                                    </td>
                                                                    <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num whitespace-nowrap">
                                                                        {fmtMoney(r.buy_unit)}
                                                                    </td>
                                                                    <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num whitespace-nowrap">
                                                                        {fmtMoney(r.sell_unit)}
                                                                    </td>
                                                                    <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="hidden sm:table-cell text-right num whitespace-nowrap">
                                                                        {r.sell_to_buy_ratio != null ? fmtNum(r.sell_to_buy_ratio, 3) : '-'}
                                                                    </td>
                                                                    <td style={{ padding: 'var(--ui-cell-py) var(--ui-cell-px)' }} className="text-right num whitespace-nowrap">
                                                                        {renderDeltaCell(r)}
                                                                    </td>
                                                                </tr>
                                                            )
                                                        })}
                                                    </Fragment>
                                                )
                                            })}
                                        </Fragment>
                                    )
                                })}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <DataTable
                        columns={columns}
                        rows={rows}
                        rowKey={(r, i) => r.key || `${r.id}-${i}`}
                        selectedKey={selectedKey}
                        onSelect={(_, key) => setSelectedKey(key)}
                        sort={sort}
                        onSortChange={setSort}
                        resetKey={`${filter}|${deltaFilterKey}|${query}|${sort.key}|${sort.dir}`}
                        emptyText="Tidak ada item Shop yang cocok."
                    />
                )}
            </div>

            {selected && (
                <>
                    <SplitHandle
                        value={inspectorPane?.width ?? UI_DEFAULTS.inspectorW}
                        min={UI_LIMITS.inspectorMin}
                        max={UI_LIMITS.inspectorMax}
                        defaultValue={UI_DEFAULTS.inspectorW}
                        direction={-1}
                        label="Ubah lebar panel detail"
                        onChange={inspectorPane?.onResize}
                    />
                    <Inspector
                        title={selected.displayName || selected.id}
                        subtitle={selected.id}
                        icon={<ItemIcon id={selected.id} size={22} />}
                        width={inspectorPane?.width ?? UI_DEFAULTS.inspectorW}
                        onClose={() => setSelectedKey(null)}
                    >
                        <div className="grid grid-cols-2 gap-2">
                            <div className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70">
                                <div className="text-[11px] text-[var(--ui-muted)]">Harga Beli / u</div>
                                <div className="num text-sm font-semibold text-[var(--ui-text)] mt-0.5">{fmtMoney(selected.buy_unit)}</div>
                                <div className="num text-[11px] text-[var(--ui-muted)]">total: {fmtMoney(selected.buy_total)}</div>
                            </div>
                            <div className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70">
                                <div className="text-[11px] text-[var(--ui-muted)]">Harga Jual / u</div>
                                <div className="num text-sm font-semibold text-[var(--ui-text)] mt-0.5">{fmtMoney(selected.sell_unit)}</div>
                                <div className="num text-[11px] text-[var(--ui-muted)]">total: {fmtMoney(selected.sell_total)}</div>
                            </div>
                        </div>

                        {(selected.buy_unit != null || selected.sell_unit != null) && (() => {
                            const stackSize = Number.isFinite(selected.stackSize) && selected.stackSize >= 1 ? selected.stackSize : 64
                            const tiers = [
                                { label: '1x', qty: 1 },
                                ...(stackSize > 16 ? [{ label: '16x', qty: 16 }] : []),
                                ...(stackSize > 1 ? [{ label: `Stack (${stackSize}x)`, qty: stackSize }] : []),
                                { label: `Shulker (${(27 * stackSize).toLocaleString()}x)`, qty: 27 * stackSize }
                            ]
                            return (
                                <div className="border-t border-[var(--ui-border)] pt-3 space-y-1.5">
                                    <div className="flex items-center justify-between text-[11px] font-medium text-[var(--ui-muted)]">
                                        <span>Kalkulator Borongan</span>
                                        <span className="num font-normal">stack: {stackSize}</span>
                                    </div>
                                    <div className="rounded-xl bg-[var(--ui-bg)]/70 overflow-hidden">
                                        <table className="w-full text-[11px] num">
                                            <thead>
                                                <tr className="border-b border-[var(--ui-border)] text-[11px] text-[var(--ui-muted)]">
                                                    <th className="py-1.5 px-2.5 text-left font-medium">Jumlah</th>
                                                    <th className="py-1.5 px-2.5 text-right font-medium">Beli</th>
                                                    <th className="py-1.5 px-2.5 text-right font-medium">Jual</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {tiers.map((t) => (
                                                    <tr key={t.label} className="border-b last:border-b-0 border-[var(--ui-border)]/50">
                                                        <td className="py-1.5 px-2.5 text-[var(--ui-muted)]">{t.label}</td>
                                                        <td className="py-1.5 px-2.5 text-right text-[var(--ui-text)]">
                                                            {selected.buy_unit != null ? fmtMoney(selected.buy_unit * t.qty) : '-'}
                                                        </td>
                                                        <td className="py-1.5 px-2.5 text-right text-[var(--ui-green)]">
                                                            {selected.sell_unit != null ? fmtMoney(selected.sell_unit * t.qty) : '-'}
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            )
                        })()}

                        {(selected.buy_unit != null || selected.sell_unit != null) && (() => {
                            const stackSize = Number.isFinite(selected.stackSize) && selected.stackSize >= 1 ? selected.stackSize : 64
                            const shulkerQty = Math.min(2304, 27 * stackSize)
                            return (
                                <div className="border-t border-[var(--ui-border)] pt-3 space-y-2">
                                    <div className="text-[11px] font-medium text-[var(--ui-muted)]">Tambah ke Keranjang</div>
                                    {selected.buyable !== false && selected.buy_unit != null && (
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="text-[11px] font-medium text-[var(--ui-accent)] w-8">Beli</span>
                                            <Button variant="secondary" size="bar" onClick={() => handleAddToCart(selected, 'buy', 1)} className="border-[var(--ui-accent)]/30 text-[var(--ui-accent)] num">+1</Button>
                                            {stackSize > 1 && (
                                                <Button variant="secondary" size="bar" onClick={() => handleAddToCart(selected, 'buy', stackSize)} className="border-[var(--ui-accent)]/30 text-[var(--ui-accent)] num">+{stackSize}</Button>
                                            )}
                                            <Button variant="secondary" size="bar" onClick={() => handleAddToCart(selected, 'buy', shulkerQty)} className="border-[var(--ui-accent)]/30 text-[var(--ui-accent)] num">+{shulkerQty}</Button>
                                        </div>
                                    )}
                                    {selected.sellable !== false && selected.sell_unit != null && (
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="text-[11px] font-medium text-[var(--ui-green)] w-8">Jual</span>
                                            <Button variant="success" size="bar" onClick={() => handleAddToCart(selected, 'sell', 1)} className="num">+1</Button>
                                            {stackSize > 1 && (
                                                <Button variant="success" size="bar" onClick={() => handleAddToCart(selected, 'sell', stackSize)} className="num">+{stackSize}</Button>
                                            )}
                                            <Button variant="success" size="bar" onClick={() => handleAddToCart(selected, 'sell', shulkerQty)} className="num">+{shulkerQty}</Button>
                                        </div>
                                    )}
                                </div>
                            )
                        })()}

                        <div className="space-y-1.5 border-t border-[var(--ui-border)] pt-2.5">
                            <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Path</span><span className="num text-[var(--ui-text)]">{selected.path}</span></div>
                            <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Page / Slot</span><span className="num text-[var(--ui-text)]">{selected.page ?? 1} / {selected.slot ?? '-'}</span></div>
                            <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Qty</span><span className="num text-[var(--ui-text)]">{selected.count ?? 1}</span></div>
                            <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Ratio</span><span className="num text-[var(--ui-text)]">{selected.sell_to_buy_ratio != null ? fmtNum(selected.sell_to_buy_ratio, 3) : '-'}</span></div>
                            <div className="flex justify-between">
                                <span className="text-[var(--ui-muted)]">dBuy</span>
                                <span className={`num ${buyDeltaCls}`}>
                                    {selected.is_new
                                        ? 'NEW'
                                        : selected.buy_delta == null
                                            ? '-'
                                            : `${fmtSignedMoney(selected.buy_delta)} (${fmtPct(selected.buy_pct)})`}
                                </span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-[var(--ui-muted)]">dSell</span>
                                <span className={`num ${selected.is_new ? 'text-[var(--ui-green)]' : selected.sell_delta > 0 ? 'text-[var(--ui-green)]' : selected.sell_delta < 0 ? 'text-[var(--ui-red)]' : 'text-[var(--ui-muted)]'}`}>
                                    {selected.is_new
                                        ? 'NEW'
                                        : selected.sell_delta == null
                                            ? '-'
                                            : `${fmtSignedMoney(selected.sell_delta)} (${fmtPct(selected.sell_pct)})`}
                                </span>
                            </div>
                            {data?.historyCapturedAt && (
                                <div className="flex justify-between"><span className="text-[var(--ui-muted)]">Baseline</span><span className="num text-[var(--ui-muted)]">{fmtDateTime(data.historyCapturedAt)}</span></div>
                            )}
                        </div>

                        <div className="border-t border-[var(--ui-border)] pt-3 space-y-2">
                            <div className="text-[11px] font-medium text-[var(--ui-muted)]">Tren Harga</div>
                            {historyState.status === 'loading' ? (
                                <div className="text-[11px] text-[var(--ui-muted)] py-2">Memuat riwayat harga...</div>
                            ) : historyState.status === 'error' ? (
                                <div className="p-2.5 rounded-xl bg-[var(--ui-bg)]/70 text-[11px] text-[var(--ui-muted)]">
                                    Riwayat harga tidak tersedia saat offline.
                                </div>
                            ) : (
                                <>
                                    <Sparkline points={historyState.points} valueKey="sell_unit" color="var(--ui-green)" label="Jual/u" />
                                    <Sparkline points={historyState.points} valueKey="buy_unit" color="var(--ui-accent)" label="Beli/u" />
                                </>
                            )}
                        </div>

                        {Array.isArray(selected.extraLore) && selected.extraLore.length > 0 && (
                            <div className="border-t border-[var(--ui-border)] pt-3 space-y-1.5">
                                <div className="text-[11px] font-medium text-[var(--ui-muted)]">Info Tambahan</div>
                                {selected.extraLore.map((line, i) => (
                                    <div key={i} className="p-2 rounded-lg bg-[var(--ui-bg)]/70 num text-[11px] text-[var(--ui-text)] break-words">
                                        {line}
                                    </div>
                                ))}
                            </div>
                        )}
                    </Inspector>
                </>
            )}

            {!cartOpen && (() => {
                const hasFlatPagination = !grouped && rows.length > 100
                const bottomOffset = hasFlatPagination
                    ? 'calc(116px + env(safe-area-inset-bottom, 0px))'
                    : 'calc(68px + env(safe-area-inset-bottom, 0px))'
                return (
                <div
                    className="sm:hidden fixed right-3 z-30 flex items-center gap-2"
                    style={{ bottom: bottomOffset }}
                >
                    <button
                        type="button"
                        aria-label="Buka tas inventory"
                        onClick={() => { setCartTab('bag'); setCartOpen(true) }}
                        className="h-11 px-3.5 rounded-full bg-[var(--ui-surface)] text-[var(--ui-text)] shadow-lg ring-1 ring-[var(--ui-border)] active:scale-95 flex items-center gap-1.5 transition"
                    >
                        <Backpack size={15} strokeWidth={1.6} aria-hidden="true" className="text-[var(--ui-muted)]" />
                        <span className="text-xs font-medium">Tas</span>
                    </button>
                    {totalCartLines > 0 && (
                        <button
                            type="button"
                            aria-label={`Buka keranjang (${totalCartLines} item)`}
                            onClick={() => { setCartTab('buy'); setCartOpen(true) }}
                            className="h-11 px-4 rounded-full bg-[var(--ui-accent)] text-[var(--ui-on-accent)] shadow-lg active:scale-95 flex items-center gap-1.5 transition"
                        >
                            <ShoppingCart size={15} strokeWidth={1.75} aria-hidden="true" />
                            <span className="num text-xs font-semibold">{totalCartLines}</span>
                        </button>
                    )}
                </div>
                )
            })()}

            <ShopCartDrawer
                open={cartOpen}
                initialTab={cartTab}
                onClose={() => setCartOpen(false)}
                user={user}
                carts={carts}
                onUpdateCart={handleUpdateCart}
                onAddItem={handleAddToCart}
                onClearCart={handleClearCart}
                onToast={onToast}
                bridgeStatus={bridgeStatus}
                onRefreshBridge={refreshBridge}
            />
        </div>
    )
}
