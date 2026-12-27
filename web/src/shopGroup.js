export function sortLocally(rows, sort) {
    if (!sort?.key) return rows
    const dir = sort.dir === 'desc' ? -1 : 1
    return rows.slice().sort((a, b) => {
        const va = a?.[sort.key]
        const vb = b?.[sort.key]
        const ma = va == null || (typeof va === 'number' && Number.isNaN(va))
        const mb = vb == null || (typeof vb === 'number' && Number.isNaN(vb))
        if (ma && mb) return 0
        if (ma) return 1
        if (mb) return -1
        if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir
        return String(va).localeCompare(String(vb)) * dir
    })
}

export function groupShopByPath(rows, sort) {
    const twoSegCounts = new Map()
    const parsed = []
    for (const item of rows) {
        const fullPath = String(item.path || 'unknown')
        const segments = fullPath.split('/').filter(Boolean)
        const root = segments[0] || 'unknown'
        if (segments.length === 2) {
            const key = `${root}/${segments[1]}`
            twoSegCounts.set(key, (twoSegCounts.get(key) || 0) + 1)
        }
        parsed.push({ item, root, segments })
    }

    const rootMap = new Map()
    for (const { item, root, segments } of parsed) {
        let subName = ''
        if (segments.length >= 3) {
            subName = segments.slice(1, -1).join('/')
        } else if (segments.length === 2) {
            const key = `${root}/${segments[1]}`
            if ((twoSegCounts.get(key) || 0) > 1) {
                subName = segments[1]
            }
        }

        let rg = rootMap.get(root)
        if (!rg) {
            rg = {
                path: root,
                root,
                items: [],
                directItems: [],
                subMap: new Map(),
                buyableCount: 0,
                sellableCount: 0,
                newCount: 0,
                maxSell: null
            }
            rootMap.set(root, rg)
        }
        rg.items.push(item)
        if (item.buyable) rg.buyableCount++
        if (item.sellable) rg.sellableCount++
        if (item.is_new) rg.newCount++
        if (typeof item.sell_unit === 'number' && (rg.maxSell == null || item.sell_unit > rg.maxSell)) {
            rg.maxSell = item.sell_unit
        }

        if (!subName) {
            rg.directItems.push(item)
        } else {
            let sg = rg.subMap.get(subName)
            if (!sg) {
                sg = {
                    key: `${root}/${subName}`,
                    segment: subName,
                    items: [],
                    buyableCount: 0,
                    sellableCount: 0,
                    newCount: 0,
                    maxSell: null
                }
                rg.subMap.set(subName, sg)
            }
            sg.items.push(item)
            if (item.buyable) sg.buyableCount++
            if (item.sellable) sg.sellableCount++
            if (item.is_new) sg.newCount++
            if (typeof item.sell_unit === 'number' && (sg.maxSell == null || item.sell_unit > sg.maxSell)) {
                sg.maxSell = item.sell_unit
            }
        }
    }

    const groups = Array.from(rootMap.values()).map((rg) => {
        const subGroups = Array.from(rg.subMap.values())
            .map((sg) => ({ ...sg, items: sortLocally(sg.items, sort) }))
            .sort((a, b) => a.segment.localeCompare(b.segment))
        return {
            path: rg.path,
            root: rg.root,
            items: sortLocally(rg.items, sort),
            directItems: sortLocally(rg.directItems, sort),
            subGroups,
            buyableCount: rg.buyableCount,
            sellableCount: rg.sellableCount,
            newCount: rg.newCount,
            maxSell: rg.maxSell
        }
    })
    groups.sort((a, b) => a.path.localeCompare(b.path))
    return groups
}
