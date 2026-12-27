import { useEffect, useRef } from 'react'
import { AlertTriangle, Briefcase, Receipt, RefreshCw, ScrollText, Store, Trophy } from 'lucide-react'
import { EmptyState, HelperTip } from '../components/ui/index.js'

const ACTIONS = [
    { kind: 'shop', label: 'Sinkron Shop Publik', desc: 'Ambil katalog /shop, normalisasi harga, dan simpan riwayat', icon: Store, isPublic: true },
    { kind: 'jobs', label: 'Sinkron Jobs Saya', desc: 'Statistik, poin, dan bonus /jobs akun pribadi', icon: Briefcase, isPublic: false },
    { kind: 'quests', label: 'Sinkron Quests Saya', desc: 'Progres harian /jobs quests akun pribadi', icon: ScrollText, isPublic: false },
    { kind: 'riwayat', label: 'Sinkron Riwayat Saya', desc: 'Gabungkan catatan transaksi /riwayat pribadi', icon: Receipt, isPublic: false },
    { kind: 'leaderboard', label: 'Sinkron Leaderboard', desc: 'Ambil /baltop dan peringkat /jobs gtop', icon: Trophy, isPublic: true }
]

export function SyncView({ logs = [], driftWarnings = [], mcState, bridgeReady = false, dataSource = 'auto', syncRunning, syncKind, backendOffline, onSync, onPublicSync, isAdmin = false }) {
    const isOnline = mcState?.status === 'online'
    const canSync = isOnline || bridgeReady
    const disabled = !canSync || syncRunning || backendOffline
    const endRef = useRef(null)
    const visibleActions = isAdmin
        ? ACTIONS
        : ACTIONS.filter((a) => a.kind !== 'shop' && a.kind !== 'leaderboard')

    useEffect(() => {
        endRef.current?.scrollIntoView({ block: 'end' })
    }, [logs])

    return (
        <div className="flex flex-col flex-1 min-h-0 overflow-hidden bg-[var(--ui-bg)]">
            <div className="shrink-0 p-3 bg-[var(--ui-surface)] border-b border-[var(--ui-border)] space-y-2.5">
                {!canSync && (
                    <div className="px-3 py-2 rounded-xl bg-[var(--ui-bg)]/70 text-xs text-[var(--ui-muted)]">
                        {dataSource === 'bridge'
                            ? 'Transaksi Otomatis sedang tidak terjangkau. Sinkronisasi akan aktif saat koneksi pulih.'
                            : 'Hubungkan bot terlebih dahulu sebelum menjalankan sinkronisasi.'}
                    </div>
                )}

                {Array.isArray(driftWarnings) && driftWarnings.length > 0 && (
                    <div className="px-3 py-2.5 rounded-xl border border-[var(--ui-yellow)]/30 bg-[var(--ui-yellow)]/10 text-xs space-y-1">
                        <div className="flex items-center gap-1.5 text-[var(--ui-yellow)] font-medium">
                            <AlertTriangle size={14} strokeWidth={1.6} aria-hidden="true" />
                            <span>Perubahan Server Terdeteksi ({driftWarnings.length})</span>
                            <HelperTip
                                label="Penjelasan Perubahan Server"
                                text="Struktur menu atau command di server (drift) berbeda dari pola yang biasa dibaca bot."
                            />
                        </div>
                        {driftWarnings.map((w, idx) => (
                            <div key={idx} className="num text-[11px] text-[var(--ui-text)] pl-5">
                                {w.message}
                            </div>
                        ))}
                    </div>
                )}

                <div className={`grid grid-cols-2 ${isAdmin ? 'lg:grid-cols-5' : 'lg:grid-cols-3'} gap-2`}>
                    {visibleActions.map((a, idx) => {
                        const Icon = a.icon
                        const runningThis = syncRunning && syncKind === a.kind
                        const isOddLast = visibleActions.length % 2 === 1 && idx === visibleActions.length - 1
                        return (
                            <button
                                key={a.kind}
                                type="button"
                                disabled={disabled}
                                onClick={() => (a.isPublic ? (onPublicSync || onSync) : onSync)(a.kind)}
                                className={`text-left p-3 rounded-xl border transition-colors ${isOddLast ? 'col-span-2 lg:col-span-1' : ''} ${
                                    runningThis
                                        ? 'bg-[var(--ui-yellow)]/10 border-[var(--ui-yellow)]/35 text-[var(--ui-yellow)]'
                                        : 'bg-[var(--ui-bg)] border-[var(--ui-border)] text-[var(--ui-text)] hover:bg-[var(--ui-hover)] disabled:opacity-50'
                                }`}
                            >
                                <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 text-xs font-semibold">
                                    {runningThis
                                        ? <RefreshCw size={15} strokeWidth={1.6} aria-hidden="true" className="animate-spin shrink-0" />
                                        : <Icon size={15} strokeWidth={1.6} aria-hidden="true" className="text-[var(--ui-muted)] shrink-0" />
                                    }
                                    <span className="truncate">{runningThis ? `${a.label}...` : a.label}</span>
                                </div>
                                <div className="text-[11px] text-[var(--ui-muted)] mt-1 leading-snug line-clamp-2 sm:line-clamp-none">{a.desc}</div>
                            </button>
                        )
                    })}
                </div>
            </div>

            <div className="flex-1 min-h-0 flex flex-col">
                <div className="shrink-0 px-3 py-2 bg-[var(--ui-surface)] border-b border-[var(--ui-border)] flex items-center justify-between text-[11px] text-[var(--ui-muted)]">
                    <span className="font-medium">Log Sinkronisasi Langsung</span>
                    <span className="num">{logs.length} baris</span>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto p-3 font-mono text-xs space-y-0.5 text-[var(--ui-text)]">
                    {logs.length === 0 ? (
                        <EmptyState
                            title="Belum ada log sinkronisasi"
                            description="Pilih salah satu tombol sinkronisasi di atas untuk melihat progres langsung."
                            className="font-sans"
                        />
                    ) : logs.map((line, i) => (
                        <div
                            key={i}
                            className={
                                line.includes('[ERROR]')
                                    ? 'text-[var(--ui-red)]'
                                    : line.includes('Done:') || line.includes('Loaded ')
                                        ? 'text-[var(--ui-green)]'
                                        : 'text-[var(--ui-text)]'
                            }
                        >
                            {line}
                        </div>
                    ))}
                    <div ref={endRef} />
                </div>
            </div>
        </div>
    )
}
