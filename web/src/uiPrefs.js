const UI_PREFIX = 'mc_esgui_ui_'
const VIEW_PREFIX = 'mc_esgui_view_'

export const THEME_META_COLORS = {
    dark: '#111318',
    light: '#f6f4ef'
}

export const UI_DEFAULTS = {
    density: 'comfortable',
    theme: 'dark',
    sidebarW: 200,
    sidebarCollapsed: false,
    inspectorW: 340
}

export const UI_LIMITS = {
    sidebarMin: 150,
    sidebarMax: 300,
    sidebarRail: 52,
    inspectorMin: 260,
    inspectorMax: 520,
    mainMin: 320,
    handleW: 6
}

export function clampNumber(value, min, max, fallback) {
    if (value == null || value === '') return fallback
    const num = Number(value)
    if (!Number.isFinite(num)) return fallback
    return Math.max(min, Math.min(max, Math.round(num)))
}

export function computePaneWidths({
    viewportW,
    sidebarW = UI_DEFAULTS.sidebarW,
    sidebarCollapsed = false,
    inspectorW = UI_DEFAULTS.inspectorW,
    hasInspector = false
} = {}) {
    let effSidebar = sidebarCollapsed
        ? UI_LIMITS.sidebarRail
        : clampNumber(sidebarW, UI_LIMITS.sidebarMin, UI_LIMITS.sidebarMax, UI_DEFAULTS.sidebarW)

    let effInspector = hasInspector
        ? clampNumber(inspectorW, UI_LIMITS.inspectorMin, UI_LIMITS.inspectorMax, UI_DEFAULTS.inspectorW)
        : 0

    if (!Number.isFinite(viewportW) || viewportW <= 0) {
        return { sidebarW: effSidebar, inspectorW: effInspector }
    }

    const handleTotal = (sidebarCollapsed ? 0 : UI_LIMITS.handleW) + (hasInspector ? UI_LIMITS.handleW : 0)
    const maxChrome = viewportW - UI_LIMITS.mainMin - handleTotal
    let overflow = (effSidebar + effInspector) - maxChrome

    if (overflow > 0 && hasInspector) {
        const shrink = Math.min(overflow, effInspector - UI_LIMITS.inspectorMin)
        effInspector -= shrink
        overflow -= shrink
    }

    if (overflow > 0 && !sidebarCollapsed) {
        const shrink = Math.min(overflow, effSidebar - UI_LIMITS.sidebarMin)
        effSidebar -= shrink
    }

    return { sidebarW: effSidebar, inspectorW: effInspector }
}

function defaultStorage() {
    return typeof localStorage !== 'undefined' ? localStorage : null
}

export function loadUiPrefs(storage = defaultStorage()) {
    if (!storage) return { ...UI_DEFAULTS }
    try {
        const rawDensity = storage.getItem(UI_PREFIX + 'density')
        const density = rawDensity === 'compact' || rawDensity === 'comfortable'
            ? rawDensity
            : UI_DEFAULTS.density
        const rawTheme = storage.getItem(UI_PREFIX + 'theme')
        const theme = rawTheme === 'light' || rawTheme === 'dark'
            ? rawTheme
            : UI_DEFAULTS.theme
        const sidebarW = clampNumber(
            storage.getItem(UI_PREFIX + 'sidebar_w'),
            UI_LIMITS.sidebarMin,
            UI_LIMITS.sidebarMax,
            UI_DEFAULTS.sidebarW
        )
        const rawCollapsed = storage.getItem(UI_PREFIX + 'sidebar_collapsed')
        const sidebarCollapsed = rawCollapsed === 'true' || rawCollapsed === '1'
        const inspectorW = clampNumber(
            storage.getItem(UI_PREFIX + 'inspector_w'),
            UI_LIMITS.inspectorMin,
            UI_LIMITS.inspectorMax,
            UI_DEFAULTS.inspectorW
        )
        return { density, theme, sidebarW, sidebarCollapsed, inspectorW }
    } catch (_) {
        return { ...UI_DEFAULTS }
    }
}

export function saveUiPref(key, value, storage = defaultStorage()) {
    if (!storage) return
    try {
        storage.setItem(UI_PREFIX + key, String(value))
    } catch (_) {
        // Ignore storage quota or private-mode errors
    }
}

export function applyTheme(theme, doc = typeof document !== 'undefined' ? document : null) {
    if (!doc?.documentElement) return
    const next = theme === 'light' ? 'light' : 'dark'
    const daisyTheme = next === 'light' ? 'mcesgui-light' : 'mcesgui'
    doc.documentElement.setAttribute('data-theme', daisyTheme)
    const meta = doc.querySelector?.('meta[name="theme-color"]')
    meta?.setAttribute?.('content', THEME_META_COLORS[next])
}

export function loadViewState(viewKey, defaults = {}, storage = defaultStorage()) {
    if (!storage) return { ...defaults }
    try {
        const raw = storage.getItem(VIEW_PREFIX + viewKey)
        if (!raw) return { ...defaults }
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return { ...defaults }
        }
        return { ...defaults, ...parsed }
    } catch (_) {
        return { ...defaults }
    }
}

export function saveViewState(viewKey, value, storage = defaultStorage()) {
    if (!storage) return
    try {
        storage.setItem(VIEW_PREFIX + viewKey, JSON.stringify(value))
    } catch (_) {
        // Ignore storage quota or private-mode errors
    }
}

export function tagStableKeys(items = [], baseKeyFn = (_, i) => String(i)) {
    const counts = new Map()
    return items.map((row, idx) => {
        const base = String(baseKeyFn(row, idx))
        const n = (counts.get(base) || 0) + 1
        counts.set(base, n)
        return {
            row,
            _rk: n === 1 ? base : `${base}#${n}`
        }
    })
}
