import { useState } from 'react'
import { Clock } from 'lucide-react'
import { fmtDateTime, fmtRelativeAge } from '../format.js'

const STALE_MS = 24 * 60 * 60 * 1000

export function SyncedBadge({ iso, checkedIso = null, label = 'Diperbarui', className = '' }) {
    const [showExact, setShowExact] = useState(false)

    if (!iso) {
        return (
            <span
                className={`inline-flex items-center gap-1 text-[11px] num text-[var(--ui-muted)] shrink-0 whitespace-nowrap ${className}`}
                title="Belum ada waktu sinkronisasi"
            >
                <Clock size={12} strokeWidth={1.6} aria-hidden="true" />
                <span>-</span>
            </span>
        )
    }
    const ts = new Date(iso).getTime()
    const isStale = Number.isFinite(ts) && (Date.now() - ts > STALE_MS)
    const exactText = fmtDateTime(iso)
    const hasDistinctCheck = Boolean(checkedIso && checkedIso !== iso)
    const detailText = hasDistinctCheck
        ? `${label}: ${exactText} | Dicek: ${fmtDateTime(checkedIso)}`
        : `${label}: ${exactText}`
    return (
        <button
            type="button"
            onClick={() => setShowExact((v) => !v)}
            aria-label={detailText}
            title={`${detailText} (ketuk untuk ubah format)`}
            className={`inline-flex items-center gap-1 text-[11px] num shrink-0 whitespace-nowrap bg-transparent border-0 p-1 -m-1 rounded-md hover:bg-[var(--ui-hover)] transition-colors ${
                isStale ? 'text-[var(--ui-yellow)]' : 'text-[var(--ui-muted)]'
            } ${className}`}
        >
            <Clock size={12} strokeWidth={1.6} aria-hidden="true" />
            <span>{showExact ? exactText : fmtRelativeAge(iso)}</span>
        </button>
    )
}
