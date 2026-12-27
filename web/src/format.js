export function fmtNum(val, decimals = 2) {
    if (val == null || !Number.isFinite(val)) return '-'
    return val.toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
    })
}

export function fmtMoney(val) {
    if (val == null || !Number.isFinite(val)) return '-'
    return `$${fmtNum(val, 2)}`
}

export function fmtPct(val, decimals = 1) {
    if (val == null || !Number.isFinite(val)) return '-'
    return `${val > 0 ? '+' : ''}${val.toFixed(decimals)}%`
}

export function fmtSignedMoney(val) {
    if (val == null || !Number.isFinite(val)) return '-'
    if (val === 0) return '$0.00'
    const abs = fmtNum(Math.abs(val), 2)
    return `${val > 0 ? '+' : '-'}$${abs}`
}

export function fmtTime(isoOrMs) {
    if (!isoOrMs) return '-'
    const d = new Date(isoOrMs)
    if (Number.isNaN(d.getTime())) return '-'
    return d.toLocaleTimeString('en-GB', { hour12: false })
}

export function fmtDateTime(isoOrMs) {
    if (!isoOrMs) return '-'
    const d = new Date(isoOrMs)
    if (Number.isNaN(d.getTime())) return '-'
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function fmtRelativeAge(isoOrMs, nowMs = Date.now()) {
    if (!isoOrMs) return '-'
    const d = new Date(isoOrMs)
    if (Number.isNaN(d.getTime())) return '-'
    const diffSec = Math.max(0, Math.floor((nowMs - d.getTime()) / 1000))
    if (diffSec < 60) return 'just now'
    const diffMin = Math.floor(diffSec / 60)
    if (diffMin < 60) return `${diffMin}m ago`
    const diffHr = Math.floor(diffMin / 60)
    if (diffHr < 24) return `${diffHr}h ago`
    const diffDay = Math.floor(diffHr / 24)
    return `${diffDay}d ago`
}
