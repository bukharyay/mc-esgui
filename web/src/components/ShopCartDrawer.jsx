import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Backpack, Check, Copy, Lock, Minus, Plus, RefreshCw, ShoppingBag, Trash2, X } from 'lucide-react'
import { fetchJson, postJson } from '../api.js'
import { ItemIcon } from './ItemIcon.jsx'
import { Button, HelperTip, SegmentedTabs, Sheet } from './ui/index.js'
import { fmtDateTime, fmtMoney } from '../format.js'

const MAX_QTY = 2304
const MAX_LINES = 54

function clampQty(n) {
    const num = Math.floor(Number(n) || 1)
    return Math.max(1, Math.min(MAX_QTY, num))
}

function statusPillClass(status) {
    if (status === 'completed') return 'text-[var(--ui-green)] bg-[var(--ui-green)]/12'
    if (status === 'queued') return 'text-[var(--ui-accent)] bg-[var(--ui-accent)]/12'
    if (status === 'pending-retry') return 'text-[var(--ui-yellow)] bg-[var(--ui-yellow)]/12'
    return 'text-[var(--ui-red)] bg-[var(--ui-red)]/12'
}

function fmtEnchant(entry) {
    if (!entry) return ''
    if (typeof entry === 'string') {
        const s = entry.trim()
        if (!s || /^\[object\s+[^\]]+\]$/i.test(s)) return ''
        return s.replace(/^minecraft:/i, '').replace(/_/g, ' ')
    }
    if (typeof entry === 'object') {
        const rawName = entry.name ?? entry.id ?? entry.key ?? entry.enchantment ?? entry.enchant ?? entry.type ?? entry.label ?? entry.title ?? ''
        const cleanName = String(rawName || '').trim().replace(/^minecraft:/i, '').replace(/_/g, ' ')
        const rawLvl = entry.level ?? entry.lvl ?? entry.rank ?? entry.value
        if (cleanName && !/^\[object\s+[^\]]+\]$/i.test(cleanName)) {
            return rawLvl != null && rawLvl !== '' && typeof rawLvl !== 'object'
                ? `${cleanName} ${rawLvl}`
                : cleanName
        }
        const pairs = Object.entries(entry)
            .filter(([, v]) => v != null && v !== '' && typeof v !== 'object')
            .map(([k, v]) => `${k.replace(/_/g, ' ')} ${String(v).replace(/^minecraft:/i, '').replace(/_/g, ' ')}`)
        return pairs.join(' ')
    }
    return ''
}

export function ShopCartDrawer({
    open,
    initialTab = 'buy',
    onClose,
    user,
    carts,
    onUpdateCart,
    onAddItem,
    onClearCart,
    onToast,
    bridgeStatus,
    onRefreshBridge
}) {
    const [tab, setTab] = useState(initialTab)
    const [deliverIfOffline, setDeliverIfOffline] = useState(true)
    const [confirming, setConfirming] = useState(false)
    const [submitting, setSubmitting] = useState(false)
    const [errorState, setErrorState] = useState(null)
    const [lastReceipt, setLastReceipt] = useState(null)
    const [orders, setOrders] = useState([])
    const [ordersLoading, setOrdersLoading] = useState(false)
    const [ordersError, setOrdersError] = useState('')
    const [bagState, setBagState] = useState({ loading: false, error: '', source: 'none', online: false, freeSlots: null, items: [] })
    const [selectedBagSlot, setSelectedBagSlot] = useState(null)

    const isActive = Boolean(user && user.status === 'active')
    const bridgeReady = Boolean(bridgeStatus?.enabled && bridgeStatus?.online)
    const player = bridgeStatus?.player || null
    const side = tab === 'sell' ? 'sell' : 'buy'
    const items = carts?.[side] || []
    const total = items.reduce((sum, it) => sum + (Number(it.unitPrice) || 0) * (Number(it.qty) || 0), 0)

    const loadOrders = useCallback(async () => {
        if (!isActive) {
            setOrders([])
            setOrdersError('')
            return
        }
        setOrdersLoading(true)
        setOrdersError('')
        try {
            const res = await fetchJson('/api/bridge/orders')
            setOrders(Array.isArray(res?.orders) ? res.orders : [])
        } catch (err) {
            setOrders([])
            setOrdersError(err?.message || 'Gagal memuat pesanan.')
        } finally {
            setOrdersLoading(false)
        }
    }, [isActive])

    const loadBag = useCallback(async () => {
        if (!isActive) {
            setBagState({ loading: false, error: '', source: 'none', online: false, freeSlots: null, items: [] })
            return
        }
        setBagState((prev) => ({ ...prev, loading: true, error: '' }))
        try {
            const res = await fetchJson('/api/me/inventory')
            setBagState({
                loading: false,
                error: '',
                source: res?.source || 'none',
                online: Boolean(res?.online),
                freeSlots: res?.freeSlots ?? null,
                items: Array.isArray(res?.items) ? res.items : []
            })
        } catch (err) {
            setBagState({ loading: false, error: err?.message || 'Gagal memuat isi tas.', source: 'none', online: false, freeSlots: null, items: [] })
        }
    }, [isActive])

    useEffect(() => {
        if (open) setTab(initialTab || 'buy')
    }, [open, initialTab])

    useEffect(() => {
        if (!open) {
            setConfirming(false)
            setLastReceipt(null)
            return
        }
        void onRefreshBridge?.()
        if (tab === 'orders') void loadOrders()
        if (tab === 'bag') void loadBag()
    }, [open, tab, onRefreshBridge, loadOrders, loadBag])

    useEffect(() => {
        setConfirming(false)
        setErrorState(null)
        setLastReceipt(null)
        setSelectedBagSlot(null)
    }, [tab])

    if (!open) return null

    const handleQtyChange = (key, nextQty) => {
        setConfirming(false)
        setErrorState(null)
        onUpdateCart(side, items.map((it) => (it.cartKey === key ? { ...it, qty: clampQty(nextQty) } : it)))
    }

    const handleRemove = (key) => {
        setConfirming(false)
        setErrorState(null)
        onUpdateCart(side, items.filter((it) => it.cartKey !== key))
    }

    const handleCopyList = async () => {
        const lines = items.map((it) => `- ${it.displayName} x${it.qty} (${fmtMoney((it.unitPrice || 0) * it.qty)})`)
        const text = `[${side.toUpperCase()}] ${fmtMoney(total)}\n${lines.join('\n')}`
        try {
            await navigator.clipboard.writeText(text)
            onToast?.('Daftar disalin', 'success')
        } catch (_) {
            onToast?.('Gagal menyalin', 'error')
        }
    }

    const handleApplyLivePrices = (liveItems = []) => {
        if (!Array.isArray(liveItems) || liveItems.length === 0) return
        const byKey = new Map()
        for (const li of liveItems) {
            if (!li?.id || !Number.isFinite(Number(li.liveUnitPrice))) continue
            byKey.set(`${li.id}|${li.displayName || ''}`, Number(li.liveUnitPrice))
            byKey.set(li.id, Number(li.liveUnitPrice))
        }
        onUpdateCart(side, items.map((it) => {
            const live = byKey.get(`${it.id}|${it.displayName}`) ?? byKey.get(it.id)
            return live != null ? { ...it, unitPrice: live } : it
        }))
        setErrorState(null)
        setConfirming(false)
        onToast?.('Harga diperbarui', 'info')
    }

    const handleSubmitOrder = async (retryOrderId = null) => {
        if (!retryOrderId && !confirming) {
            setConfirming(true)
            return
        }
        setSubmitting(true)
        setErrorState(null)
        setLastReceipt(null)
        try {
            const body = retryOrderId
                ? { retryOrderId }
                : {
                    side,
                    deliverIfOffline: side === 'buy' ? deliverIfOffline : false,
                    maxSlippagePct: 1.0,
                    items: items.slice(0, MAX_LINES).map((it) => ({
                        id: it.id,
                        displayName: it.displayName,
                        shopPath: it.shopPath,
                        qty: clampQty(it.qty)
                    }))
                }
            const res = await postJson('/api/bridge/orders', body)
            setConfirming(false)
            setLastReceipt(res)
            if (!retryOrderId) onClearCart(side)
            onToast?.(
                res.status === 'queued'
                    ? `Masuk antrean (/klaim): ${fmtMoney(res.total)}`
                    : `Pesanan selesai: ${fmtMoney(res.total)}`,
                'success'
            )
            void onRefreshBridge?.()
            void loadOrders()
            if (side === 'sell') void loadBag()
        } catch (err) {
            setConfirming(false)
            setErrorState({
                reason: err?.payload?.reason || 'error',
                message: err?.message || 'Pesanan gagal.',
                retryable: Boolean(err?.payload?.retryable),
                orderId: err?.payload?.orderId || null,
                items: Array.isArray(err?.payload?.items) ? err.payload.items : null
            })
            onToast?.(err?.message || 'Pesanan gagal', 'error')
            if (err?.payload?.retryable) void loadOrders()
        } finally {
            setSubmitting(false)
        }
    }

    const selectedBagItem = bagState.items.find((it, i) => `${it.slot}-${i}` === selectedBagSlot) || null
    const canCheckout = isActive && bridgeReady && items.length > 0 && !submitting && (side === 'buy' || player?.online)

    const drawerTitle = (
        <span className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-[var(--ui-accent)]/12 text-[var(--ui-accent)] flex items-center justify-center shrink-0">
                {tab === 'bag' ? <Backpack size={15} strokeWidth={1.6} aria-hidden="true" /> : <ShoppingBag size={15} strokeWidth={1.6} aria-hidden="true" />}
            </span>
            <span className="truncate font-semibold text-sm text-[var(--ui-text)]">
                {tab === 'bag' ? 'Tas' : tab === 'orders' ? 'Pesanan' : 'Keranjang Shop'}
            </span>
            <span
                className={`inline-block w-1.5 h-1.5 rounded-full shrink-0 ${bridgeReady ? 'bg-[var(--ui-green)]' : 'bg-[var(--ui-muted)]/50'}`}
                title={bridgeReady ? 'Transaksi Otomatis aktif' : 'Transaksi Otomatis offline'}
            />
            <HelperTip
                label="Penjelasan Transaksi Otomatis"
                text="Koneksi langsung (Bridge) ke plugin toko server untuk beli, jual, dan cek tas tanpa bot manual."
            />
        </span>
    )

    const drawerSubtitle = isActive && player?.ok ? (
        <span className="num text-[11px] text-[var(--ui-muted)] truncate">
            {fmtMoney(player.balance)}
            <span className="mx-1.5 opacity-40">/</span>
            {player.online ? `online${player.freeSlots != null ? ` (${player.freeSlots} slot kosong)` : ''}` : 'offline'}
        </span>
    ) : null

    const headerActions = (
        <Button
            variant="ghost"
            size="sm"
            iconOnly
            aria-label="Muat ulang"
            title="Muat ulang"
            onClick={() => {
                void onRefreshBridge?.()
                if (tab === 'orders') void loadOrders()
                if (tab === 'bag') void loadBag()
            }}
        >
            <RefreshCw size={14} strokeWidth={1.6} aria-hidden="true" />
        </Button>
    )

    const bagFooter = tab === 'bag' && selectedBagItem ? (() => {
        const enchantLabels = Array.isArray(selectedBagItem.enchants)
            ? selectedBagItem.enchants.map(fmtEnchant).filter(Boolean)
            : []
        return (
            <div className="space-y-2.5 text-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                    <ItemIcon id={selectedBagItem.id} size={26} />
                    <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold text-[var(--ui-text)]">{selectedBagItem.displayName}</div>
                        <div className="num text-[11px] text-[var(--ui-muted)]">
                            x{selectedBagItem.count}
                            {selectedBagItem.sell_unit != null ? ` / Est. ${fmtMoney(selectedBagItem.sell_unit * selectedBagItem.count)}` : ''}
                        </div>
                    </div>
                    <Button
                        variant="ghost"
                        size="bar"
                        iconOnly
                        aria-label="Tutup detail item"
                        onClick={() => setSelectedBagSlot(null)}
                    >
                        <X size={14} strokeWidth={1.6} aria-hidden="true" />
                    </Button>
                </div>
                {selectedBagItem.enchants?.length > 0 && enchantLabels.length > 0 && (
                    <div className="text-[11px] text-[var(--ui-accent)] leading-snug capitalize">
                        {enchantLabels.join(', ')}
                    </div>
                )}
                {selectedBagItem.sellable ? (
                    <Button
                        variant="primary"
                        size="md"
                        fullWidth
                        className="bg-[var(--ui-green)] text-[var(--ui-on-green)]"
                        onClick={() => {
                            onAddItem?.({
                                id: selectedBagItem.id,
                                displayName: selectedBagItem.displayName,
                                path: selectedBagItem.shopPath || '',
                                stackSize: selectedBagItem.stackSize || 64,
                                sell_unit: selectedBagItem.sell_unit,
                                sellable: true
                            }, 'sell', selectedBagItem.count)
                            setTab('sell')
                        }}
                    >
                        Tambah x{selectedBagItem.count} ke Jual
                    </Button>
                ) : (
                    <div className="text-[11px] text-[var(--ui-muted)]">
                        {selectedBagItem.enchants?.length > 0
                            ? `Item memiliki ${selectedBagItem.enchants.length} enchant dan dikunci dari jual cepat.`
                            : 'Tidak bisa dijual di Shop.'}
                    </div>
                )}
            </div>
        )
    })() : null

    const cartFooter = (tab === 'buy' || tab === 'sell') ? (
        <div className="space-y-2.5">
            {side === 'buy' && (
                <label className="flex items-center justify-between text-[11px] text-[var(--ui-muted)] cursor-pointer">
                    <span>Antrekan ke /klaim jika sedang offline</span>
                    <input
                        type="checkbox"
                        className="toggle toggle-xs"
                        checked={deliverIfOffline}
                        onChange={(e) => setDeliverIfOffline(e.target.checked)}
                    />
                </label>
            )}
            {side === 'sell' && bridgeReady && player?.ok && !player.online && (
                <div className="text-[11px] text-[var(--ui-yellow)]">
                    Masuk ke server untuk menjual barang.
                </div>
            )}
            <div className="flex items-baseline justify-between">
                <span className="text-xs text-[var(--ui-muted)]">{side === 'buy' ? 'Total' : 'Est. hasil'}</span>
                <span className={`num font-semibold text-base ${side === 'sell' ? 'text-[var(--ui-green)]' : 'text-[var(--ui-text)]'}`}>
                    {fmtMoney(total)}
                </span>
            </div>
            <div className="flex items-center gap-2">
                <Button
                    variant="secondary"
                    size="md"
                    iconOnly
                    aria-label="Salin daftar keranjang sebagai teks"
                    disabled={items.length === 0}
                    onClick={() => void handleCopyList()}
                    title="Salin daftar belanja sebagai teks"
                    className="text-[var(--ui-muted)] hover:text-[var(--ui-text)]"
                >
                    <Copy size={15} strokeWidth={1.6} aria-hidden="true" />
                </Button>
                {items.length > 0 && (
                    <Button
                        variant="secondary"
                        size="md"
                        onClick={() => { onClearCart(side); setConfirming(false); setErrorState(null) }}
                        className="text-[var(--ui-muted)] hover:text-[var(--ui-red)]"
                    >
                        Hapus
                    </Button>
                )}
                <Button
                    variant={confirming ? 'warning-solid' : 'primary'}
                    size="md"
                    disabled={!canCheckout}
                    onClick={() => void handleSubmitOrder()}
                    className={`flex-1 ${!confirming && side === 'sell' ? 'bg-[var(--ui-green)] text-[var(--ui-on-green)]' : ''}`.trim()}
                >
                    {submitting
                        ? 'Memproses...'
                        : !isActive
                            ? 'Masuk dulu'
                            : !bridgeReady
                                ? 'Offline (Hitung)'
                                : confirming
                                    ? `Konfirmasi ${side === 'sell' ? 'Jual' : 'Beli'}`
                                    : `Bayar ${side === 'sell' ? 'Jual' : 'Beli'}`}
                </Button>
            </div>
        </div>
    ) : null

    return (
        <Sheet
            open={open}
            onClose={onClose}
            ariaLabel={tab === 'bag' ? 'Tas inventory' : tab === 'orders' ? 'Pesanan' : 'Keranjang Shop'}
            title={drawerTitle}
            subtitle={drawerSubtitle}
            headerActions={headerActions}
            footer={bagFooter || cartFooter}
            panelClassName="h-[86dvh] sm:h-full"
            bodyClassName="px-4 pb-4 space-y-2.5 text-xs"
        >
            <div className="sticky top-0 z-10 -mx-4 px-4 pt-3 pb-2.5 bg-[var(--ui-surface)]">
                <SegmentedTabs
                    fullWidth
                    ariaLabel="Tab keranjang dan tas"
                    value={tab}
                    onChange={setTab}
                    items={[
                        { id: 'buy', label: 'Beli', count: (carts?.buy || []).length },
                        { id: 'sell', label: 'Jual', count: (carts?.sell || []).length },
                        { id: 'bag', label: 'Tas', count: bagState.items.length || null },
                        { id: 'orders', label: 'Pesanan', count: null }
                    ]}
                />
            </div>

            {bridgeStatus?.enabled && !bridgeStatus?.online && bridgeStatus?.errorReason && tab !== 'bag' && (
                        <div className="px-3 py-2 rounded-xl bg-[var(--ui-yellow)]/10 text-[11px] flex items-center gap-2 text-[var(--ui-yellow)]">
                            <AlertTriangle size={13} strokeWidth={1.6} className="shrink-0" />
                            <span className="truncate">
                                <span className="num font-medium">{bridgeStatus.errorReason}</span>
                                {bridgeStatus.errorMessage ? ` - ${bridgeStatus.errorMessage}` : ''}
                            </span>
                        </div>
                    )}

                    {tab === 'bag' ? (
                        !isActive ? (
                            <div className="py-12 text-center space-y-1">
                                <div className="text-[var(--ui-text)] font-medium">Perlu masuk akun</div>
                                <div className="text-[11px] text-[var(--ui-muted)]">Akun aktif diperlukan untuk membaca isi tas.</div>
                            </div>
                        ) : bagState.loading ? (
                            <div className="py-12 text-center text-[var(--ui-muted)]">Memuat isi tas...</div>
                        ) : bagState.error ? (
                            <div className="py-10 text-center space-y-2">
                                <div className="text-[var(--ui-red)] font-medium">Gagal membaca tas</div>
                                <div className="text-[11px] text-[var(--ui-muted)]">{bagState.error}</div>
                                <Button variant="secondary" size="sm" onClick={() => void loadBag()}>
                                    Coba Lagi
                                </Button>
                            </div>
                        ) : bagState.items.length === 0 ? (
                            <div className="py-12 text-center space-y-1">
                                <div className="text-[var(--ui-text)] font-medium">
                                    {bagState.source === 'none' ? 'Tas belum tersedia' : 'Tas kosong'}
                                </div>
                                <div className="text-[11px] text-[var(--ui-muted)]">
                                    {bagState.source === 'none'
                                        ? 'Menunggu data Transaksi Otomatis atau bot online.'
                                        : `Sumber: ${bagState.source}`}
                                </div>
                            </div>
                        ) : (
                            <>
                                <div className="flex items-center justify-between text-[11px] text-[var(--ui-muted)] px-0.5">
                                    <span>{bagState.items.length} tumpuk</span>
                                    <span className="num capitalize">
                                        {bagState.source}
                                        {bagState.freeSlots != null ? ` / ${bagState.freeSlots} kosong` : ''}
                                    </span>
                                </div>

                                <div className="grid grid-cols-4 gap-2">
                                    {bagState.items.map((it, i) => {
                                        const key = `${it.slot}-${i}`
                                        const selected = selectedBagSlot === key
                                        const hasEnch = Array.isArray(it.enchants) && it.enchants.length > 0
                                        return (
                                            <button
                                                key={key}
                                                type="button"
                                                onClick={() => setSelectedBagSlot(selected ? null : key)}
                                                className={`relative aspect-square rounded-xl flex flex-col items-center justify-center p-1.5 transition-colors ${selected
                                                        ? 'bg-[var(--ui-accent)]/15 ring-1 ring-[var(--ui-accent)]/60'
                                                        : 'bg-[var(--ui-bg)]/85 hover:bg-[var(--ui-hover)]'
                                                    }`}
                                                title={`${it.displayName} x${it.count}`}
                                            >
                                                <ItemIcon id={it.id} size={28} />
                                                <span className="absolute bottom-1 right-1.5 num text-[11px] font-medium text-[var(--ui-text)]">
                                                    {it.count}
                                                </span>
                                                {hasEnch ? (
                                                    <Lock size={10} strokeWidth={1.75} aria-hidden="true" className="absolute top-1.5 left-1.5 text-[var(--ui-accent)]" />
                                                ) : it.sellable ? (
                                                    <span className="absolute top-1.5 left-1.5 w-1.5 h-1.5 rounded-full bg-[var(--ui-green)]" aria-hidden="true" />
                                                ) : null}
                                            </button>
                                        )
                                    })}
                                </div>
                            </>
                        )
                    ) : tab === 'orders' ? (
                        !isActive ? (
                            <div className="py-12 text-center text-[var(--ui-muted)]">Masuk untuk melihat riwayat pesanan.</div>
                        ) : ordersLoading ? (
                            <div className="py-12 text-center text-[var(--ui-muted)]">Memuat pesanan...</div>
                        ) : ordersError ? (
                            <div className="py-10 text-center space-y-2">
                                <div className="text-[var(--ui-red)] font-medium">Gagal memuat pesanan</div>
                                <div className="text-[11px] text-[var(--ui-muted)]">{ordersError}</div>
                                <Button variant="secondary" size="sm" onClick={() => void loadOrders()}>
                                    Coba Lagi
                                </Button>
                            </div>
                        ) : orders.length === 0 ? (
                            <div className="py-12 text-center text-[var(--ui-muted)]">Belum ada pesanan.</div>
                        ) : orders.map((o) => (
                            <div key={o.orderId} className="p-3 rounded-xl bg-[var(--ui-bg)]/80 space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="num font-medium text-[var(--ui-text)] truncate">{o.orderId}</span>
                                    <span className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${statusPillClass(o.status)}`}>
                                        {o.status}
                                    </span>
                                </div>
                                <div className="flex items-center justify-between text-[11px] num text-[var(--ui-muted)]">
                                    <span className="uppercase">{o.side}{o.delivery ? ` / ${o.delivery}` : ''}</span>
                                    <span className="text-[var(--ui-text)]">{fmtMoney(o.total)}</span>
                                </div>
                                <div className="text-[11px] text-[var(--ui-muted)] truncate">
                                    {(o.items || []).map((i) => `${i.displayName || i.id} x${i.qty}`).join(', ')}
                                </div>
                                <div className="flex items-center justify-between pt-0.5 text-[11px] text-[var(--ui-muted)]">
                                    <span>{fmtDateTime(o.createdAt)}</span>
                                    {o.status === 'pending-retry' && bridgeReady && (
                                        <Button
                                            variant="warning"
                                            size="bar"
                                            disabled={submitting}
                                            onClick={() => void handleSubmitOrder(o.orderId)}
                                        >
                                            Ulangi
                                        </Button>
                                    )}
                                </div>
                            </div>
                        ))
                    ) : (
                        <>
                            {lastReceipt && (
                                <div className="p-3 rounded-xl bg-[var(--ui-green)]/12 text-[11px] flex items-start gap-2.5">
                                    <Check size={15} strokeWidth={1.8} className="text-[var(--ui-green)] shrink-0 mt-0.5" />
                                    <div className="min-w-0">
                                        <div className="font-semibold text-[var(--ui-green)]">
                                            {lastReceipt.status === 'queued' ? 'Masuk antrean (/klaim)' : 'Pesanan Selesai'}
                                        </div>
                                        <div className="num text-[var(--ui-text)]">
                                            {fmtMoney(lastReceipt.total)}
                                            {lastReceipt.balanceAfter != null ? ` / Saldo ${fmtMoney(lastReceipt.balanceAfter)}` : ''}
                                        </div>
                                    </div>
                                </div>
                            )}

                            {errorState && (
                                <div className="p-3 rounded-xl bg-[var(--ui-red)]/12 text-[11px] space-y-2">
                                    <div className="flex items-start gap-2 text-[var(--ui-red)]">
                                        <AlertTriangle size={14} strokeWidth={1.6} className="shrink-0 mt-0.5" />
                                        <div>
                                            <div className="font-medium num">{errorState.reason}</div>
                                            <div className="text-[var(--ui-text)]/90">{errorState.message}</div>
                                        </div>
                                    </div>
                                    {errorState.reason === 'price-changed' && errorState.items?.length > 0 && (
                                        <Button
                                            variant="secondary"
                                            size="bar"
                                            onClick={() => handleApplyLivePrices(errorState.items)}
                                            className="border-[var(--ui-accent)]/35 text-[var(--ui-accent)]"
                                        >
                                            Pakai harga terbaru
                                        </Button>
                                    )}
                                    {errorState.retryable && errorState.orderId && bridgeReady && (
                                        <Button
                                            variant="warning"
                                            size="bar"
                                            disabled={submitting}
                                            onClick={() => void handleSubmitOrder(errorState.orderId)}
                                        >
                                            Ulangi Pesanan Sama
                                        </Button>
                                    )}
                                </div>
                            )}

                            {items.length === 0 ? (
                                <div className="py-12 text-center space-y-1">
                                    <div className="text-[var(--ui-text)] font-medium">Keranjang kosong</div>
                                    <div className="text-[11px] text-[var(--ui-muted)]">
                                        {side === 'sell' ? 'Tambahkan item dari Shop atau Tas.' : 'Ketuk item di Shop untuk menambahkan.'}
                                    </div>
                                </div>
                            ) : items.map((it) => {
                                const stackSize = Number.isFinite(it.stackSize) && it.stackSize >= 1 ? it.stackSize : 64
                                return (
                                    <div key={it.cartKey} className="p-3 rounded-xl bg-[var(--ui-bg)]/80 space-y-2.5">
                                        <div className="flex items-center gap-2.5 min-w-0">
                                            <ItemIcon id={it.id} size={26} />
                                            <div className="min-w-0 flex-1">
                                                <div className="truncate font-medium text-[var(--ui-text)]">{it.displayName}</div>
                                                <div className="num text-[11px] text-[var(--ui-muted)]">
                                                    {fmtMoney(it.unitPrice)} / biji
                                                </div>
                                            </div>
                                            <div className={`num font-semibold shrink-0 ${side === 'sell' ? 'text-[var(--ui-green)]' : 'text-[var(--ui-text)]'}`}>
                                                {fmtMoney((it.unitPrice || 0) * it.qty)}
                                            </div>
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                iconOnly
                                                aria-label={`Hapus ${it.displayName}`}
                                                onClick={() => handleRemove(it.cartKey)}
                                                className="hover:text-[var(--ui-red)]"
                                                title="Hapus"
                                            >
                                                <Trash2 size={14} strokeWidth={1.6} aria-hidden="true" />
                                            </Button>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                iconOnly
                                                aria-label={`Kurangi jumlah ${it.displayName}`}
                                                onClick={() => handleQtyChange(it.cartKey, it.qty - 1)}
                                            >
                                                <Minus size={13} strokeWidth={1.6} aria-hidden="true" />
                                            </Button>
                                            <input
                                                type="number"
                                                aria-label={`Jumlah ${it.displayName}`}
                                                min={1}
                                                max={MAX_QTY}
                                                value={it.qty}
                                                onChange={(e) => handleQtyChange(it.cartKey, e.target.value)}
                                                className="w-16 h-10 md:h-8 num text-center text-xs rounded-lg bg-[var(--ui-surface)] border border-[var(--ui-border)] text-[var(--ui-text)]"
                                            />
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                iconOnly
                                                aria-label={`Tambah jumlah ${it.displayName}`}
                                                onClick={() => handleQtyChange(it.cartKey, it.qty + 1)}
                                            >
                                                <Plus size={13} strokeWidth={1.6} aria-hidden="true" />
                                            </Button>
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                onClick={() => handleQtyChange(it.cartKey, it.qty + stackSize)}
                                                className="num text-[11px] text-[var(--ui-muted)] hover:text-[var(--ui-text)]"
                                            >
                                                +{stackSize}
                                            </Button>
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                onClick={() => handleQtyChange(it.cartKey, it.qty + (27 * stackSize))}
                                                className="num text-[11px] text-[var(--ui-muted)] hover:text-[var(--ui-text)] ml-auto"
                                            >
                                                +Box
                                            </Button>
                                        </div>
                                    </div>
                                )
                            })}
                        </>
                    )}
        </Sheet>
    )
}
