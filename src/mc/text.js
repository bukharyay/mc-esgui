export function stripMcFormatting(str = '') {
    return String(str)
        .replace(/§[0-9a-fk-orx]/gi, '')
        .replace(/[\uE000-\uF8FF\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/gu, '')
        .replace(/\s+/g, ' ')
        .trim()
}

export function extractCompoundText(node) {
    if (node == null) return []
    if (typeof node === 'string') {
        try {
            const parsed = JSON.parse(node)
            if (parsed !== null && typeof parsed === 'object') {
                return extractCompoundText(parsed)
            }
            return parsed != null ? [String(parsed)] : []
        } catch (_) {
            return [node]
        }
    }
    if (Array.isArray(node)) return node.flatMap(extractCompoundText)
    if (typeof node === 'object') {
        if ((node.type === 'compound' || node.type === 'list') && node.value != null) {
            return extractCompoundText(node.value)
        }
        if (node.type === 'string' && typeof node.value === 'string') {
            return [node.value]
        }
        const out = []
        if (typeof node.text === 'string') out.push(node.text)
        if (node.text && typeof node.text === 'object') out.push(...extractCompoundText(node.text))
        if (typeof node.translate === 'string') out.push(node.translate)
        if (Array.isArray(node.with)) out.push(...extractCompoundText(node.with))
        if (node.extra) out.push(...extractCompoundText(node.extra))
        if (node.value && typeof node.value === 'object') out.push(...extractCompoundText(node.value))
        return out
    }
    return []
}

export function extractDisplayName(item) {
    if (!item) return ''
    const custom =
        item.nbt?.value?.display?.value?.Name?.value ??
        item.components?.find((c) => c.type === 'custom_name')?.data
    if (custom != null) {
        const txt = stripMcFormatting(extractCompoundText(custom).join(''))
        if (txt) return txt
    }
    return stripMcFormatting(item.displayName || item.name || '')
}

export function extractLoreLines(item) {
    if (!item) return []
    const raw =
        item.nbt?.value?.display?.value?.Lore?.value?.value ??
        item.components?.find((c) => c.type === 'lore')?.data ??
        []
    if (!Array.isArray(raw)) return []
    return raw.map((e) => stripMcFormatting(extractCompoundText(e).join(''))).filter(Boolean)
}
