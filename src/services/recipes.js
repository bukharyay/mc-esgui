import { createRequire } from 'node:module'
import { loadMcData } from '../utils/mcData.js'

const require = createRequire(import.meta.url)
const recipeCtorCache = new Map()

function loadRecipeClass(version = '26.1') {
    const key = String(version || '26.1')
    if (recipeCtorCache.has(key)) return recipeCtorCache.get(key)
    const prMod = require('prismarine-recipe')
    const mod = prMod(key) || prMod('1.21.4') || null
    const Recipe = mod?.Recipe || null
    recipeCtorCache.set(key, Recipe)
    return Recipe
}

function recipeSignature(inputs = [], output = []) {
    const normInputs = inputs
        .map(([id, qty]) => [String(id || '').trim().toLowerCase(), Number(qty) || 0])
        .sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1])
        .map(([id, qty]) => `${id}:${qty}`)
        .join(',')
    const outId = String(output[0] || '').trim().toLowerCase()
    const outQty = Number(output[1]) || 0
    return `${outId}:${outQty}<-${normInputs}`
}

function formatRecipeName(inputs, output, itemsByName) {
    const label = (id) => itemsByName?.[id]?.displayName || id
    const inText = inputs.map(([id, qty]) => (qty > 1 ? `${qty} ${label(id)}` : label(id))).join(' + ')
    const outText = output[1] > 1 ? `${output[1]} ${label(output[0])}` : label(output[0])
    return `${inText} -> ${outText}`
}

export function buildExpandedRecipes(normalizedShop = [], curatedRecipes = [], {
    version = '26.1',
    maxAutoRecipes = 600
} = {}) {
    const mcData = loadMcData(version)
    const Recipe = loadRecipeClass(version)
    const itemsByName = mcData?.itemsByName || {}
    const itemsById = mcData?.items || {}

    const byId = new Map()
    const ambiguousIds = new Set()
    for (const item of normalizedShop || []) {
        if (!item?.id) continue
        if (!byId.has(item.id)) {
            byId.set(item.id, item)
        } else {
            const prev = byId.get(item.id)
            if ((prev.buy_unit ?? null) !== (item.buy_unit ?? null) || (prev.sell_unit ?? null) !== (item.sell_unit ?? null)) {
                ambiguousIds.add(item.id)
            }
        }
    }

    const recipes = []
    const seenSignatures = new Set()

    for (const raw of curatedRecipes || []) {
        if (!raw || !Array.isArray(raw.inputs) || !Array.isArray(raw.output)) continue
        const sig = recipeSignature(raw.inputs, raw.output)
        if (seenSignatures.has(sig)) continue
        seenSignatures.add(sig)
        recipes.push({ ...raw, source: 'curated' })
    }
    const curatedCount = recipes.length

    let autoCount = 0
    if (mcData && Recipe && maxAutoRecipes > 0) {
        const sellableIds = []
        for (const [id, item] of byId.entries()) {
            if (ambiguousIds.has(id)) continue
            if (item.sell_unit == null) continue
            if (itemsByName[id]) sellableIds.push(id)
        }
        sellableIds.sort((a, b) => a.localeCompare(b))

        outer: for (const outId of sellableIds) {
            const mcItem = itemsByName[outId]
            const rawList = mcData.recipes?.[mcItem.id]
            if (!Array.isArray(rawList) || rawList.length === 0) continue

            for (const raw of rawList) {
                if (autoCount >= maxAutoRecipes) break outer
                let parsed
                try {
                    parsed = new Recipe(raw)
                } catch (_) {
                    continue
                }
                const delta = parsed?.delta
                if (!Array.isArray(delta) || delta.length < 2) continue

                const inputs = []
                let output = null
                let valid = true

                for (const d of delta) {
                    if (!d || !Number.isFinite(d.count) || d.count === 0) {
                        valid = false
                        break
                    }
                    if (d.metadata != null && d.metadata !== 0) {
                        valid = false
                        break
                    }
                    const def = itemsById[d.id]
                    if (!def?.name) {
                        valid = false
                        break
                    }
                    if (d.count < 0) {
                        if (ambiguousIds.has(def.name)) {
                            valid = false
                            break
                        }
                        const shopIn = byId.get(def.name)
                        if (!shopIn || shopIn.buy_unit == null) {
                            valid = false
                            break
                        }
                        inputs.push([def.name, Math.abs(d.count)])
                    } else {
                        if (output !== null || def.name !== outId) {
                            valid = false
                            break
                        }
                        output = [def.name, d.count]
                    }
                }

                if (!valid || !output || inputs.length === 0) continue
                if (inputs.some(([inId]) => inId === output[0])) continue

                inputs.sort((a, b) => a[0].localeCompare(b[0]))
                const sig = recipeSignature(inputs, output)
                if (seenSignatures.has(sig)) continue
                seenSignatures.add(sig)

                recipes.push({
                    name: formatRecipeName(inputs, output, itemsByName),
                    action: 'craft',
                    inputs,
                    output,
                    source: 'auto'
                })
                autoCount++
            }
        }
    }

    return { recipes, curatedCount, autoCount }
}
