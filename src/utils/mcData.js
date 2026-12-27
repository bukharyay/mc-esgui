import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const cachedByVersion = new Map()

export function loadMcData(version = '26.1') {
    const key = String(version || '26.1')
    if (cachedByVersion.has(key)) return cachedByVersion.get(key)
    const mcDataMod = require('minecraft-data')
    const data = mcDataMod(key) || mcDataMod('1.21.4') || null
    cachedByVersion.set(key, data)
    return data
}

export function getItemStackSize(itemId, version = '26.1') {
    const id = String(itemId || '').trim().toLowerCase()
    if (!id) return 64
    const data = loadMcData(version)
    const raw = data?.itemsByName?.[id]?.stackSize
    return Number.isFinite(raw) && raw >= 1 ? raw : 64
}
