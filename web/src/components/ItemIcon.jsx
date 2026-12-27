import { useEffect, useState } from 'react'
import { Package } from 'lucide-react'
import { buildItemIconCandidates, normalizeItemId } from '../itemIcon.js'

const resolvedCache = new Map()

export function ItemIcon({ id, action = null, size = 16, className = '' }) {
    const norm = normalizeItemId(id)
    const normAction = String(action || '').trim().toLowerCase()
    const cacheKey = norm ? (normAction ? `${norm}|${normAction}` : norm) : ''
    const candidates = buildItemIconCandidates(norm, { action: normAction })
    const cached = cacheKey ? resolvedCache.get(cacheKey) : undefined

    const [index, setIndex] = useState(0)
    const [failed, setFailed] = useState(cached === null || candidates.length === 0)

    useEffect(() => {
        if (!cacheKey || candidates.length === 0) {
            setFailed(true)
            setIndex(0)
            return
        }
        const hit = resolvedCache.get(cacheKey)
        if (hit === null) {
            setFailed(true)
            setIndex(0)
        } else if (typeof hit === 'string') {
            const hitIdx = candidates.indexOf(hit)
            setFailed(false)
            setIndex(hitIdx >= 0 ? hitIdx : 0)
        } else {
            setFailed(false)
            setIndex(0)
        }
    }, [cacheKey])

    if (!norm || failed || index >= candidates.length) {
        return (
            <span
                style={{ width: size, height: size }}
                className={`inline-flex items-center justify-center shrink-0 rounded-[2px] border border-[var(--ui-border)] bg-[var(--ui-bg)] text-[var(--ui-muted)] ${className}`}
                aria-hidden="true"
            >
                <Package size={Math.max(10, size - 4)} strokeWidth={1.5} />
            </span>
        )
    }

    const src = candidates[index]
    const isFlatTexture = src.includes('cdn.jsdelivr.net')
    return (
        <img
            src={src}
            alt=""
            width={size}
            height={size}
            loading="lazy"
            decoding="async"
            aria-hidden="true"
            style={{ width: size, height: size, imageRendering: isFlatTexture ? 'pixelated' : 'auto' }}
            className={`inline-block shrink-0 object-contain select-none ${className}`}
            onLoad={() => {
                resolvedCache.set(cacheKey, src)
            }}
            onError={() => {
                const next = index + 1
                if (next < candidates.length) {
                    setIndex(next)
                } else {
                    resolvedCache.set(cacheKey, null)
                    setFailed(true)
                }
            }}
        />
    )
}
