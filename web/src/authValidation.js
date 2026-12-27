export const WEB_USER_RE = /^[A-Za-z0-9_.-]{3,24}$/
export const MC_USER_RE = /^\.?[A-Za-z0-9_]{3,16}$/
export const MIN_PASSWORD_LEN = 8
export const MAX_PASSWORD_LEN = 128

export function validateWebUsernameInput(raw) {
    const value = String(raw ?? '').trim()
    if (!value) return 'Username web wajib diisi.'
    if (!WEB_USER_RE.test(value)) {
        return 'Username web harus 3-24 karakter (huruf, angka, _, ., -).'
    }
    return ''
}

export function validateMcUsernameInput(raw, { reserved = ['mc-esgui'] } = {}) {
    const value = String(raw ?? '').trim()
    if (!value) return 'Username Minecraft wajib diisi.'
    if (!MC_USER_RE.test(value)) {
        return 'Username MC harus 3-16 karakter (huruf, angka, _; titik di depan opsional untuk Bedrock).'
    }
    const lower = value.toLowerCase()
    const bare = lower.startsWith('.') ? lower.slice(1) : lower
    const reservedSet = new Set((reserved || []).map((r) => String(r || '').trim().toLowerCase()).filter(Boolean))
    if (reservedSet.has(lower) || reservedSet.has(bare)) {
        return 'Username Minecraft tersebut dicadangkan untuk Bot Tamu.'
    }
    return ''
}

export function validatePasswordInput(raw, { requiredOnly = false } = {}) {
    const value = String(raw ?? '')
    if (!value) return 'Kata sandi wajib diisi.'
    if (requiredOnly) return ''
    if (value.length < MIN_PASSWORD_LEN || value.length > MAX_PASSWORD_LEN) {
        return `Kata sandi harus ${MIN_PASSWORD_LEN}-${MAX_PASSWORD_LEN} karakter.`
    }
    return ''
}

export function detectMcPlatform(raw) {
    return String(raw ?? '').trim().startsWith('.') ? 'bedrock' : 'java'
}

export function normalizeMcUsernameForPlatform(raw, platform = 'java') {
    const bare = String(raw ?? '').trim().replace(/^\.+/, '')
    if (!bare) return ''
    return platform === 'bedrock' ? `.${bare}` : bare
}

export function validateAuthForm({ mode = 'login', webUsername = '', mcUsername = '', password = '' } = {}) {
    const isRegister = mode === 'register'
    return {
        webUsername: validateWebUsernameInput(webUsername),
        mcUsername: isRegister ? validateMcUsernameInput(mcUsername) : '',
        password: validatePasswordInput(password, { requiredOnly: !isRegister })
    }
}
