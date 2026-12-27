import { createElement as h, useState, useMemo, useEffect, useRef } from 'react'
import { Box, Text } from 'ink'
import { useSafeInput } from '../useSafeInput.js'
import { searchShop } from '../../services/shop.js'
import { makeShopItemKeys, computePriceDeltas } from '../../services/history.js'
import { cycleSort, toggleSortDir, sortRows } from '../../utils/tableSort.js'
import { ScrollTable, computeWindowStart } from '../components/ScrollTable.js'
import { getIcons } from '../icons.js'
import { hitTestTableRow, isMouseSequence, stripMouseSequences } from '../mouse.js'

const FILTERS = ['all', 'buyable', 'sellable']
const SORT_FIELDS = [
    { key: null, label: 'Default', defaultDir: 'asc' },
    { key: 'sell_unit', label: 'Sell/u', defaultDir: 'desc' },
    { key: 'buy_unit', label: 'Buy/u', defaultDir: 'asc' },
    { key: 'sell_to_buy_ratio', label: 'Ratio', defaultDir: 'desc' },
    { key: 'sell_pct', label: 'dSell%', defaultDir: 'desc' },
    { key: 'displayName', label: 'Name', defaultDir: 'asc' }
]

function fmtNum(val) {
    if (val == null || !Number.isFinite(val)) return '-'
    return val.toFixed(2)
}

function fmtDeltaPct(val, row) {
    if (row?.is_new) return 'NEW'
    if (val == null || !Number.isFinite(val)) return '-'
    return `${val > 0 ? '+' : ''}${val.toFixed(1)}%`
}

function fmtBaseline(iso) {
    if (!iso) return ''
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return ''
    const p = (n) => String(n).padStart(2, '0')
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function filterExtraLore(lore = []) {
    return lore
        .map((l) => String(l || '').trim())
        .filter((l) => {
            if (!l) return false
            if (/^(buy price|sell price|usage:|cannot be bought|cannot be sold|left click|right click|shift\s*\+)/i.test(l)) return false
            if (/^[\u25a0\u255a\u00bb\s]*\$\s*[0-9]/.test(l) || /cannot be bought|cannot be sold/i.test(l)) return false
            if (/click to (buy|sell)/i.test(l)) return false
            return true
        })
}

export function ShopTab({
    items = [],
    shopCatalog = [],
    shopHistoryPrev = null,
    height = 16,
    width = 80,
    setInputFocused,
    icons = getIcons(false),
    mouseEvents = null,
    contentStartRow = 6
}) {
    const [query, setQuery] = useState('')
    const [searching, setSearching] = useState(false)
    const [filterIdx, setFilterIdx] = useState(0)
    const [sort, setSort] = useState({ key: null, dir: 'asc' })
    const [selectedIndex, setSelectedIndex] = useState(0)
    const lastMouseSeqRef = useRef(mouseEvents?.seq ?? -1)

    const enriched = useMemo(() => {
        const keys = makeShopItemKeys(items)
        const deltas = computePriceDeltas(items, shopHistoryPrev)
        const loreBySlot = new Map()
        for (const cat of shopCatalog) {
            const slotKey = `${cat?.path ?? ''}|${cat?.page ?? 1}|${cat?.slot ?? ''}|${cat?.id ?? ''}`
            loreBySlot.set(slotKey, cat?.lore || [])
        }
        return items.map((item, i) => {
            const key = keys[i]
            const slotKey = `${item?.path ?? ''}|${item?.page ?? 1}|${item?.slot ?? ''}|${item?.id ?? ''}`
            const d = deltas.get(key) || { buy_delta: null, sell_delta: null, buy_pct: null, sell_pct: null, is_new: false }
            return {
                ...item,
                _key: key,
                ...d,
                _extraLore: filterExtraLore(loreBySlot.get(slotKey) || [])
            }
        })
    }, [items, shopCatalog, shopHistoryPrev])

    const filter = FILTERS[filterIdx]
    const visibleRows = useMemo(() => {
        const filtered = searchShop(enriched, { query, filter })
        return sortRows(filtered, sort)
    }, [enriched, query, filter, sort])

    const tableHeight = Math.max(4, height - 3)
    const bodyHeight = Math.max(1, tableHeight - 2)
    const pageJump = Math.max(1, tableHeight - 3)
    const safeIdx = visibleRows.length ? Math.min(selectedIndex, visibleRows.length - 1) : 0
    const viewStart = computeWindowStart(visibleRows.length, safeIdx, bodyHeight)

    useEffect(() => {
        if (!mouseEvents || mouseEvents.seq === lastMouseSeqRef.current) return
        lastMouseSeqRef.current = mouseEvents.seq
        for (const ev of mouseEvents.events || []) {
            if (ev.type === 'wheel_up') {
                setSelectedIndex((prev) => Math.max(0, prev - 3))
            } else if (ev.type === 'wheel_down') {
                setSelectedIndex((prev) => Math.min(Math.max(0, visibleRows.length - 1), prev + 3))
            } else if (ev.type === 'press' && ev.button === 0) {
                const visibleCount = Math.min(bodyHeight, Math.max(0, visibleRows.length - viewStart))
                const rel = hitTestTableRow(ev.y, contentStartRow + 2, visibleCount)
                if (rel >= 0) setSelectedIndex(viewStart + rel)
            }
        }
    }, [mouseEvents, visibleRows.length, bodyHeight, viewStart, contentStartRow])

    useSafeInput((input, key) => {
        if (isMouseSequence(input)) return
        if (searching) {
            if (key.escape || key.return) {
                setSearching(false)
                setInputFocused(false)
                return
            }
            if (key.backspace || key.delete) {
                setQuery((prev) => prev.slice(0, -1))
                setSelectedIndex(0)
                return
            }
            if (!key.ctrl && !key.meta && input) {
                const clean = stripMouseSequences(input)
                if (clean) {
                    setQuery((prev) => prev + clean)
                    setSelectedIndex(0)
                }
            }
            return
        }

        if (input === '/') {
            setSearching(true)
            setInputFocused(true)
            return
        }
        if (input === 'f') {
            setFilterIdx((prev) => (prev + 1) % FILTERS.length)
            setSelectedIndex(0)
            return
        }
        if (input === 'o') {
            setSort((prev) => cycleSort(prev, SORT_FIELDS))
            setSelectedIndex(0)
            return
        }
        if (input === 'O') {
            setSort((prev) => toggleSortDir(prev))
            setSelectedIndex(0)
            return
        }
        if (key.upArrow || input === 'k') {
            setSelectedIndex((prev) => Math.max(0, prev - 1))
        } else if (key.downArrow || input === 'j') {
            setSelectedIndex((prev) => Math.min(Math.max(0, visibleRows.length - 1), prev + 1))
        } else if (key.pageUp) {
            setSelectedIndex((prev) => Math.max(0, prev - pageJump))
        } else if (key.pageDown) {
            setSelectedIndex((prev) => Math.min(Math.max(0, visibleRows.length - 1), prev + pageJump))
        }
    })

    const nameWidth = Math.max(14, Math.min(24, width - 54))
    const pathWidth = Math.max(10, Math.min(18, width - 60))
    const columns = [
        { key: 'displayName', label: 'Item', width: nameWidth },
        { key: 'path', label: 'Section', width: pathWidth },
        { key: 'count', label: 'Qty', width: 3, align: 'right' },
        { key: 'buy_unit', label: 'Buy/u', width: 8, align: 'right', format: fmtNum },
        { key: 'sell_unit', label: 'Sell/u', width: 8, align: 'right', format: fmtNum },
        { key: 'sell_to_buy_ratio', label: 'Ratio', width: 6, align: 'right', format: fmtNum },
        { key: 'sell_pct', label: 'd%', width: 6, align: 'right', format: fmtDeltaPct }
    ]

    const sortMeta = SORT_FIELDS.find((f) => f.key === sort.key) || SORT_FIELDS[0]
    const sortDirLabel = sort.key ? ` ${sort.dir === 'asc' ? icons.sortAsc : icons.sortDesc}` : ''
    const selected = visibleRows[safeIdx] || null

    let deltaPrefix = ''
    if (selected?.is_new) {
        deltaPrefix = 'NEW | '
    } else if (selected?.sell_delta != null || selected?.buy_delta != null) {
        const sPart = selected.sell_delta != null
            ? `dSell:${selected.sell_delta > 0 ? '+' : ''}${selected.sell_delta.toFixed(2)}${selected.sell_pct != null ? `(${selected.sell_pct > 0 ? '+' : ''}${selected.sell_pct.toFixed(1)}%)` : ''}`
            : ''
        const bPart = selected.buy_delta != null
            ? `dBuy:${selected.buy_delta > 0 ? '+' : ''}${selected.buy_delta.toFixed(2)}`
            : ''
        const ts = fmtBaseline(shopHistoryPrev?.captured_at)
        deltaPrefix = `${[sPart, bPart].filter(Boolean).join(' ')}${ts ? ` vs ${ts}` : ''} | `
    }

    const detail1 = selected
        ? `${deltaPrefix}${selected.id} | B:${fmtNum(selected.buy_total)} S:${fmtNum(selected.sell_total)} | p.${selected.page ?? 1} s${selected.slot ?? '-'} ${selected.path}`
        : 'Select an item to inspect details.'
    const detail2 = selected?._extraLore?.length
        ? `Lore: ${selected._extraLore.join(' | ')}`
        : selected
            ? `Lore: (standard price lore) | Name: ${selected.displayName}`
            : ''

    return h(
        Box,
        { flexDirection: 'column', height, width },
        h(
            Box,
            { justifyContent: 'space-between', marginBottom: 0 },
            h(
                Text,
                { color: searching ? 'cyan' : 'white', wrap: 'truncate-end' },
                searching ? `Search: ${query}_` : `Search: ${query || '(/)'}`
            ),
            h(
                Text,
                { color: 'yellow', wrap: 'truncate-end' },
                `${filter.toUpperCase()} (${visibleRows.length}/${items.length}) | Sort:${sortMeta.label}${sortDirLabel}`
            )
        ),
        h(ScrollTable, {
            columns,
            rows: visibleRows,
            selectedIndex: safeIdx,
            height: tableHeight,
            emptyText: 'No shop items match the current search/filter.'
        }),
        h(
            Text,
            {
                color: selected?.is_new
                    ? 'green'
                    : (selected?.sell_delta > 0 ? 'green' : selected?.sell_delta < 0 ? 'red' : 'gray'),
                wrap: 'truncate-end'
            },
            detail1
        ),
        h(Text, { color: 'gray', wrap: 'truncate-end' }, detail2)
    )
}
