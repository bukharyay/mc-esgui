export function parseCompactNumber(raw) {
    if (raw == null) return null
    const s = String(raw).trim().replace(/,/g, '').replace(/\s+/g, '')
    const m = s.match(/^(-?[0-9]+(?:\.[0-9]+)?)([kmb])?$/i)
    if (!m) return null
    const base = Number(m[1])
    if (!Number.isFinite(base)) return null
    const suffix = (m[2] || '').toLowerCase()
    const mult = suffix === 'b' ? 1e9 : suffix === 'm' ? 1e6 : suffix === 'k' ? 1e3 : 1
    const val = base * mult
    return Number.isFinite(val) ? val : null
}
