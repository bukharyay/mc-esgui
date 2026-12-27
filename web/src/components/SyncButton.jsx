import { RefreshCw } from 'lucide-react'

export function SyncButton({
    kind,
    label = 'Sinkron',
    isOnline = false,
    canSync = undefined,
    bridgeReady = false,
    syncRunning = false,
    syncKind = null,
    backendOffline = false,
    iconOnly = false,
    onSync
}) {
    const allowed = canSync ?? isOnline
    const runningThis = Boolean(syncRunning && syncKind === kind)
    const disabled = !allowed || syncRunning || backendOffline
    const title = backendOffline
        ? 'Backend tidak terjangkau'
        : !allowed
            ? 'Hubungkan bot untuk sinkron'
            : runningThis
                ? `Menyinkronkan ${kind}...`
                : syncRunning
                    ? 'Sinkronisasi lain sedang berjalan'
                    : bridgeReady && !isOnline
                        ? `Sinkronkan ${kind} via Transaksi Otomatis`
                        : `Sinkronkan ${kind}`

    if (iconOnly) {
        return (
            <button
                type="button"
                disabled={disabled}
                aria-label={title}
                title={title}
                onClick={() => onSync?.(kind)}
                className={`inline-flex items-center justify-center w-8 h-8 rounded-lg shrink-0 transition-colors disabled:opacity-40 ${
                    runningThis
                        ? 'text-[var(--ui-yellow)] bg-[var(--ui-yellow)]/12'
                        : 'text-[var(--ui-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-hover)]'
                }`}
            >
                <RefreshCw size={15} strokeWidth={1.6} aria-hidden="true" className={runningThis ? 'animate-spin' : ''} />
            </button>
        )
    }

    return (
        <button
            type="button"
            disabled={disabled}
            onClick={() => onSync?.(kind)}
            title={title}
            className={`inline-flex items-center justify-center gap-1.5 h-8 md:h-7 px-2.5 rounded-lg border text-xs font-medium shrink-0 whitespace-nowrap transition-colors ${
                runningThis
                    ? 'bg-[var(--ui-yellow)]/12 text-[var(--ui-yellow)] border-[var(--ui-yellow)]/35'
                    : 'bg-[var(--ui-bg)] text-[var(--ui-text)] border-[var(--ui-border)] hover:bg-[var(--ui-hover)] disabled:opacity-50'
            }`}
        >
            <RefreshCw size={12} strokeWidth={1.6} aria-hidden="true" className={runningThis ? 'animate-spin' : ''} />
            <span>{runningThis ? 'Menyinkron...' : label}</span>
        </button>
    )
}
