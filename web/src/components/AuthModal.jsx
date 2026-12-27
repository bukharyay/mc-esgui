import { useEffect, useId, useRef, useState } from 'react'
import { postJson } from '../api.js'
import {
    MAX_PASSWORD_LEN,
    MIN_PASSWORD_LEN,
    normalizeMcUsernameForPlatform,
    validateAuthForm
} from '../authValidation.js'
import { Button, Field, Input, PasswordInput, PlatformSelector, SegmentedTabs, Sheet } from './ui/index.js'

const EMPTY_FIELD_ERRORS = { webUsername: '', mcUsername: '', password: '' }
const PLATFORM_STORAGE_KEY = 'mc_esgui_platform'

function loadPreferredPlatform() {
    try {
        const raw = localStorage.getItem(PLATFORM_STORAGE_KEY)
        return raw === 'bedrock' ? 'bedrock' : 'java'
    } catch (_) {
        return 'java'
    }
}

function savePreferredPlatform(next) {
    try {
        localStorage.setItem(PLATFORM_STORAGE_KEY, next === 'bedrock' ? 'bedrock' : 'java')
    } catch (_) {
        // Ignore storage errors
    }
}

export function AuthModal({ open, onClose, onAuthSuccess, registrationEnabled = true }) {
    const [tab, setTab] = useState('login')
    const [platform, setPlatform] = useState(loadPreferredPlatform)
    const [webUsername, setWebUsername] = useState('')
    const [password, setPassword] = useState('')
    const [mcUsername, setMcUsername] = useState('')
    const [fieldErrors, setFieldErrors] = useState(EMPTY_FIELD_ERRORS)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [submitting, setSubmitting] = useState(false)
    const firstInputRef = useRef(null)
    const formId = useId()

    useEffect(() => {
        if (!open) {
            setError('')
            setNotice('')
            setPassword('')
            setFieldErrors(EMPTY_FIELD_ERRORS)
            return
        }
        const id = requestAnimationFrame(() => firstInputRef.current?.focus?.())
        return () => cancelAnimationFrame(id)
    }, [open])

    const clearFieldError = (field) => {
        setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: '' } : prev))
    }

    const handleTabChange = (next) => {
        setTab(next)
        setError('')
        setNotice('')
        setFieldErrors(EMPTY_FIELD_ERRORS)
    }

    const handlePlatformChange = (next) => {
        setPlatform(next)
        savePreferredPlatform(next)
        setMcUsername((prev) => String(prev || '').replace(/^\.+/, ''))
        clearFieldError('mcUsername')
    }

    const handleMcChange = (raw) => {
        const cleaned = platform === 'bedrock' ? raw.replace(/^\.+/, '') : raw
        setMcUsername(cleaned)
        clearFieldError('mcUsername')
    }

    const effectiveMcUsername = tab === 'register'
        ? normalizeMcUsernameForPlatform(mcUsername, platform)
        : ''

    const handleSubmit = async (ev) => {
        ev.preventDefault()
        setError('')
        setNotice('')
        const nextErrors = validateAuthForm({
            mode: tab,
            webUsername,
            mcUsername: effectiveMcUsername,
            password
        })
        setFieldErrors(nextErrors)
        if (nextErrors.webUsername || nextErrors.mcUsername || nextErrors.password) {
            return
        }
        setSubmitting(true)
        try {
            if (tab === 'login') {
                const res = await postJson('/api/auth/login', { webUsername: webUsername.trim(), password })
                setPassword('')
                onAuthSuccess?.(res.user)
                onClose?.()
            } else {
                const res = await postJson('/api/auth/register', {
                    webUsername: webUsername.trim(),
                    password,
                    mcUsername: effectiveMcUsername
                })
                setNotice(`Akun "${res.user.webUsername}" berhasil dibuat (status: menunggu). Tunggu persetujuan admin sebelum masuk penuh.`)
                setPassword('')
                setFieldErrors(EMPTY_FIELD_ERRORS)
                setTab('login')
            }
        } catch (err) {
            setError(err?.message || 'Permintaan gagal.')
        } finally {
            setSubmitting(false)
        }
    }

    return (
        <Sheet
            open={open}
            onClose={onClose}
            variant="modal"
            maxWidthClass="sm:max-w-sm"
            title={tab === 'login' ? 'Masuk Akun' : 'Daftar Akun'}
            ariaLabel="Autentikasi akun"
        >
            <form noValidate onSubmit={handleSubmit} className="p-4 space-y-3.5 text-xs">
                <SegmentedTabs
                    fullWidth
                    ariaLabel="Pilih masuk atau daftar"
                    value={tab}
                    onChange={handleTabChange}
                    items={[
                        { id: 'login', label: 'Masuk' },
                        { id: 'register', label: 'Daftar' }
                    ]}
                />

                <PlatformSelector
                    value={platform}
                    onChange={handlePlatformChange}
                    compact
                    label="Perangkat Minecraft"
                    ariaLabel="Pilih perangkat Minecraft Android atau PC/Java"
                />

                {tab === 'register' && !registrationEnabled && (
                    <div className="p-2.5 rounded-xl border border-[var(--ui-yellow)]/30 bg-[var(--ui-yellow)]/10 text-[var(--ui-yellow)] text-[11px]">
                        Pendaftaran akun sedang ditutup oleh admin.
                    </div>
                )}
                {notice && (
                    <div className="p-2.5 rounded-xl border border-[var(--ui-green)]/30 bg-[var(--ui-green)]/10 text-[var(--ui-green)] text-[11px]">
                        {notice}
                    </div>
                )}
                {error && (
                    <div role="alert" className="p-2.5 rounded-xl border border-[var(--ui-red)]/30 bg-[var(--ui-red)]/10 text-[var(--ui-red)] text-[11px]">
                        {error}
                    </div>
                )}

                <Field
                    id={`${formId}-web`}
                    label="Username Web"
                    help={tab === 'login'
                        ? (platform === 'bedrock'
                            ? 'Pemain Android tetap masuk memakai Username Web (bukan .gamertag).'
                            : 'Masuk memakai Username Web akunmu, bukan username Minecraft.')
                        : undefined}
                    error={fieldErrors.webUsername}
                >
                    {({ id, describedBy, error: hasErr }) => (
                        <Input
                            id={id}
                            ref={firstInputRef}
                            type="text"
                            required
                            autoComplete="username"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            value={webUsername}
                            onChange={(e) => { setWebUsername(e.target.value); clearFieldError('webUsername') }}
                            placeholder="contoh: pemain_satu"
                            error={hasErr}
                            aria-describedby={describedBy}
                        />
                    )}
                </Field>

                {tab === 'register' && (
                    <Field
                        id={`${formId}-mc`}
                        label={platform === 'bedrock' ? 'Gamertag Minecraft Android' : 'Username Minecraft PC / Java'}
                        help={platform === 'bedrock'
                            ? 'Titik (.) otomatis ditambahkan di depan agar cocok dengan Floodgate.'
                            : '3-16 huruf, angka, atau garis bawah.'}
                        error={fieldErrors.mcUsername}
                    >
                        {({ id, describedBy, error: hasErr }) => (
                            <div className={`flex items-stretch rounded-lg bg-[var(--ui-bg)] border overflow-hidden focus-within:border-[var(--ui-accent)] ${hasErr ? 'border-[var(--ui-red)]/70' : 'border-[var(--ui-border)]'}`}>
                                {platform === 'bedrock' && (
                                    <span
                                        aria-hidden="true"
                                        className="px-3 flex items-center justify-center bg-[var(--ui-hover)] border-r border-[var(--ui-border)] num font-semibold text-[var(--ui-accent)] text-sm select-none"
                                    >
                                        .
                                    </span>
                                )}
                                <input
                                    id={id}
                                    type="text"
                                    required
                                    autoCapitalize="none"
                                    autoCorrect="off"
                                    spellCheck={false}
                                    value={mcUsername}
                                    onChange={(e) => handleMcChange(e.target.value)}
                                    placeholder={platform === 'bedrock' ? 'contoh: BedrockUser' : 'contoh: Pemain_1'}
                                    aria-invalid={hasErr ? 'true' : undefined}
                                    aria-describedby={describedBy}
                                    className="w-full h-11 sm:h-9 px-3 bg-transparent text-[var(--ui-text)] text-xs focus:outline-none"
                                />
                            </div>
                        )}
                    </Field>
                )}

                <Field
                    id={`${formId}-pw`}
                    label="Kata Sandi"
                    error={fieldErrors.password}
                >
                    {({ id, describedBy, error: hasErr }) => (
                        <PasswordInput
                            id={id}
                            required
                            minLength={tab === 'register' ? MIN_PASSWORD_LEN : 1}
                            maxLength={MAX_PASSWORD_LEN}
                            autoComplete={tab === 'register' ? 'new-password' : 'current-password'}
                            value={password}
                            onChange={(e) => { setPassword(e.target.value); clearFieldError('password') }}
                            placeholder={tab === 'register' ? 'Minimal 8 karakter' : 'Masukkan kata sandi'}
                            error={hasErr}
                            describedBy={describedBy}
                            resetKey={`${open}-${tab}`}
                        />
                    )}
                </Field>

                <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    fullWidth
                    disabled={submitting || (tab === 'register' && !registrationEnabled)}
                >
                    {submitting ? 'Memproses...' : (tab === 'login' ? 'Masuk' : 'Buat Akun')}
                </Button>
            </form>
        </Sheet>
    )
}
