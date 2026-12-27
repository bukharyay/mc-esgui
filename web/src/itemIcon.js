export const ITEM_ICON_PRIMARY_BASE = 'https://api.minecraftitems.xyz/api/item'
export const ITEM_ICON_CDN_BASE =
    'https://cdn.jsdelivr.net/gh/InventivetalentDev/minecraft-assets@26.3/assets/minecraft/textures'

const WOOD_TYPES = new Set([
    'oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak',
    'mangrove', 'cherry', 'bamboo', 'crimson', 'warped', 'pale_oak'
])

const MOB_ACTIONS = new Set(['kill', 'tame', 'breed', 'shear', 'milk'])

const DEFAULT_JOB_ICONS = {
    brewer: 'brewing_stand',
    builder: 'brick_stairs',
    crafter: 'crafting_table',
    digger: 'wooden_shovel',
    enchanter: 'enchanting_table',
    explorer: 'leather_boots',
    farmer: 'wooden_hoe',
    fisherman: 'fishing_rod',
    hunter: 'bow',
    miner: 'wooden_pickaxe',
    weaponsmith: 'crafting_table',
    woodcutter: 'birch_log'
}

export function getJobIconId(jobName, catalogList = []) {
    const key = String(jobName || '').trim().toLowerCase()
    if (!key) return ''
    if (Array.isArray(catalogList)) {
        const hit = catalogList.find((c) => String(c?.name || '').trim().toLowerCase() === key)
        if (hit?.id) return hit.id
    }
    return DEFAULT_JOB_ICONS[key] || ''
}

const ACTION_ICONS = {
    break: 'iron_pickaxe',
    place: 'bricks',
    kill: 'iron_sword',
    craft: 'crafting_table',
    smelt: 'furnace',
    brew: 'brewing_stand',
    fish: 'fishing_rod',
    enchant: 'enchanting_table',
    repair: 'anvil',
    tame: 'bone',
    breed: 'wheat',
    shear: 'shears',
    milk: 'milk_bucket',
    collect: 'bundle',
    explore: 'compass',
    brush: 'brush',
    tntbreak: 'tnt'
}

export function getActionIconId(action) {
    const key = String(action || '').trim().toLowerCase()
    return ACTION_ICONS[key] || ''
}

const SHOP_GROUP_ALIASES = {
    wood: 'oak_log',
    stone: 'stone_bricks',
    natural: 'moss_block',
    crops: 'wheat',
    food: 'cooked_beef',
    enchanting: 'enchanted_book',
    potions: 'potion',
    spawners: 'spawner',
    spawn_eggs: 'pig_spawn_egg',
    mob_drops: 'gunpowder',
    dyes: 'blue_dye',
    decorative: 'rose_bush',
    decorative_blocks: 'bricks',
    decorative_block: 'bricks',
    tools: 'iron_pickaxe',
    misc: 'bundle',
    resources: 'diamond_ore',
    storage: 'red_bundle',
    z_everythingelse: 'chest',
    unknown: 'chest'
}

export function getShopGroupIconId(segment, sectionMap = null) {
    const key = String(segment || '').trim().toLowerCase()
    if (!key) return ''
    const hasOwn = sectionMap && typeof sectionMap === 'object' && Object.hasOwn(sectionMap, key)
    const mapped = hasOwn ? sectionMap[key] : ''
    const normalizedMapped = typeof mapped === 'string' && mapped.trim() ? normalizeItemId(mapped) : ''
    if (normalizedMapped && normalizedMapped !== 'chest') {
        return normalizedMapped
    }
    return Object.hasOwn(SHOP_GROUP_ALIASES, key) ? SHOP_GROUP_ALIASES[key] : key
}

export function normalizeItemId(rawId) {
    return String(rawId || '')
        .trim()
        .toLowerCase()
        .replace(/^minecraft:/, '')
        .replace(/[\s-]+/g, '_')
}

export function buildItemIconCandidates(rawId, { action = null } = {}) {
    const id = normalizeItemId(rawId)
    if (!id || !/^[a-z0-9_]+$/.test(id)) return []

    const list = []
    const normAction = String(action || '').trim().toLowerCase()
    if (MOB_ACTIONS.has(normAction)) {
        if (id === 'player') {
            list.push(`${ITEM_ICON_PRIMARY_BASE}/player_head`)
        } else if (!id.endsWith('_spawn_egg')) {
            list.push(`${ITEM_ICON_PRIMARY_BASE}/${id}_spawn_egg`)
        }
    }

    list.push(
        `${ITEM_ICON_PRIMARY_BASE}/${id}`,
        `${ITEM_ICON_CDN_BASE}/item/${id}.png`,
        `${ITEM_ICON_CDN_BASE}/block/${id}.png`
    )

    const blockAliasMatch = id.match(/^(.+?)_(stairs|slab|fence_gate|fence|wall|pressure_plate|button)$/)
    if (blockAliasMatch) {
        const stem = blockAliasMatch[1]
        const candidates = []
        if (WOOD_TYPES.has(stem)) {
            candidates.push(`${stem}_planks`)
        } else {
            candidates.push(stem)
            if (stem.endsWith('_brick')) candidates.push(`${stem}s`)
            if (stem.endsWith('_tile')) candidates.push(`${stem}s`)
        }
        for (const base of candidates) {
            list.push(`${ITEM_ICON_CDN_BASE}/block/${base}.png`)
        }
    }

    return [...new Set(list)]
}
