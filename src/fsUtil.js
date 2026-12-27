import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export function readJsonSafe(filePath, fallback) {
    try {
        const raw = fs.readFileSync(filePath, 'utf8')
        const parsed = JSON.parse(raw)
        if (Array.isArray(fallback) && !Array.isArray(parsed)) return fallback
        if (fallback != null && typeof fallback === 'object' && !Array.isArray(fallback)) {
            if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback
        }
        return parsed
    } catch (_) {
        return fallback
    }
}

export function writeTextAtomic(filePath, text) {
    const dir = path.dirname(filePath)
    fs.mkdirSync(dir, { recursive: true })
    const tmp = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`
    try {
        fs.writeFileSync(tmp, text, 'utf8')
        fs.renameSync(tmp, filePath)
    } catch (err) {
        try { fs.unlinkSync(tmp) } catch (_) {}
        throw err
    }
}

export function writeJsonAtomic(filePath, data) {
    writeTextAtomic(filePath, JSON.stringify(data, null, 2))
}
