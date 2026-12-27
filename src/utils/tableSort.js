export function cycleSort(current, fields = []) {
    if (!fields.length) return { key: null, dir: 'asc' }
    const idx = fields.findIndex((f) => f.key === current?.key)
    const next = fields[(idx + 1) % fields.length]
    return { key: next.key, dir: next.defaultDir || 'asc' }
}

export function toggleSortDir(current) {
    return {
        key: current?.key ?? null,
        dir: current?.dir === 'asc' ? 'desc' : 'asc'
    }
}

function isMissing(val) {
    return val === null || val === undefined || (typeof val === 'number' && Number.isNaN(val))
}

export function sortRows(rows = [], sort = { key: null, dir: 'asc' }, getter = (row, key) => row?.[key]) {
    const copy = rows.slice()
    if (!sort?.key) return copy
    const factor = sort.dir === 'desc' ? -1 : 1
    copy.sort((a, b) => {
        const va = getter(a, sort.key)
        const vb = getter(b, sort.key)
        const ma = isMissing(va)
        const mb = isMissing(vb)
        if (ma && mb) return 0
        if (ma) return 1
        if (mb) return -1
        if (typeof va === 'number' && typeof vb === 'number') {
            return (va - vb) * factor
        }
        return String(va).localeCompare(String(vb)) * factor
    })
    return copy
}
