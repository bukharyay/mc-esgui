import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Check, CheckCircle2, Copy, KeyRound, Link2, ShieldAlert, Trash2 } from 'lucide-react'
import { deleteJson, postJson } from '../api.js'
import {
    MAX_PASSWORD_LEN,
    MIN_PASSWORD_LEN,
    detectMcPlatform,
    normalizeMcUsernameForPlatform,
    validateMcUsernameInput,
    validatePasswordInput
} from '../authValidation.js'
import { Button, HelperTip, PasswordInput, PlatformSelector, SegmentedTabs, StatusBadge, Surface } from '../components/ui/index.js'
import { fmtDateTime } from '../format.js'

function statusTone(status) {
    if (status === 'active') return 'success'
    if (status === 'pending') return 'warning'
    return 'danger'
}

function statusLabel(status) {
    if (status === 'active') return 'Aktif'
    if (status === 'pending') return 'Menunggu'
    if (status === 'suspended') return 'Ditangguhkan'
    if (status === 'rejected') return 'Ditolak'
    return status
}

export function AccountView({ user, microsoftAuthEnabled = false, dataSource = 'auto', bridgeOnline = false, onUserUpdated, onDeleted, onToast }) {
    const showLegacyBotAuth = dataSource !== 'bridge' || microsoftAuthEnabled
    const [mcPlatform, setMcPlatform] = useState(() => detectMcPlatform(user?.mcUsername))
    const [mcUsername, setMcUsername] = useState(() => String(user?.mcUsername || '').replace(/^\.+/, ''))
    const [mcPassword, setMcPassword] = useState('')
    const [mcAuthMode, setMcAuthMode] = useState(user?.mcAuthMode === 'microsoft' ? 'microsoft' : 'offline')
    const [authModePassword, setAuthModePassword] = useState('')
    const [cachePassword, setCachePassword] = useState('')
    const [curPassword, setCurPassword] = useState('')
    const [newPassword, setNewPassword] = useState('')
    const [delPassword, setDelPassword] = useState('')
    const [busy, setBusy] = useState('')
    const [errors, setErrors] = useState({})
    const [pwResetSeq, setPwResetSeq] = useState(0)
    const [bridgeLinkReady, setBridgeLinkReady] = useState(false)
    const formId = useId()
    const clearErr = (k) => setErrors((prev) => (prev[k] ? { ...prev, [k]: '' } : prev))
    const [pairInfo, setPairInfo] = useState(null)
    const [pairNow, setPairNow] = useState(() => Date.now())
    const [copiedCmd, setCopiedCmd] = useState(false)
    const onUserUpdatedRef = useRef(onUserUpdated)
    const onToastRef = useRef(onToast)
    const pairPollInFlightRef = useRef(false)
    const copyTimerRef = useRef(null)

    useEffect(() => { onUserUpdatedRef.current = onUserUpdated }, [onUserUpdated])
    useEffect(() => { onToastRef.current = onToast }, [onToast])
    useEffect(() => () => { if (copyTimerRef.current) clearTimeout(copyTimerRef.current) }, [])

    useEffect(() => {
        setMcAuthMode(user?.mcAuthMode === 'microsoft' ? 'microsoft' : 'offline')
    }, [user?.mcAuthMode])

    useEffect(() => {
        setMcPlatform(detectMcPlatform(user?.mcUsername))
        setMcUsername(String(user?.mcUsername || '').replace(/^\.+/, ''))
    }, [user?.mcUsername])

    useEffect(() => {
        setPairInfo(null)
    }, [user?.id, user?.mcUsername, user?.mcVerified])

    useEffect(() => {
        let active = true
        fetch('/api/bridge/status', { credentials: 'same-origin' })
            .then((r) => (r.ok ? r.json() : null))
            .then((st) => {
                if (!active) return
                setBridgeLinkReady(Boolean(st?.enabled && st?.online && st?.capabilities?.link))
            })
            .catch(() => {
                if (active) setBridgeLinkReady(false)
            })
        return () => { active = false }
    }, [user?.id])

    const checkPairStatus = useCallback(async ({ silent = false } = {}) => {
        if (pairPollInFlightRef.current) return
        pairPollInFlightRef.current = true
        if (!silent) setBusy('link-check')
        try {
            const res = await postJson('/api/account/link/verify', {})
            if (res.status === 'verified' && res.user) {
                setPairInfo(null)
                onUserUpdatedRef.current?.(res.user)
                onToastRef.current?.('Akun Minecraft berhasil diverifikasi.', 'success')
            } else if (res.status === 'expired') {
                setPairInfo(null)
                if (!silent) onToastRef.current?.('Kode verifikasi sudah kedaluwarsa. Silakan minta kode baru.', 'error')
            } else if (!silent) {
                onToastRef.current?.('Belum terverifikasi. Ketik perintah di dalam game lalu coba lagi.', 'info')
            }
        } catch (err) {
            if (err?.status === 404) setPairInfo(null)
            if (!silent) onToastRef.current?.(err.message || 'Gagal mengecek status verifikasi', 'error')
        } finally {
            pairPollInFlightRef.current = false
            if (!silent) setBusy('')
        }
    }, [])

    useEffect(() => {
        if (!pairInfo?.expiresAt || user?.mcVerified) return undefined
        const expMs = Date.parse(pairInfo.expiresAt)
        const tickTimer = setInterval(() => setPairNow(Date.now()), 1000)
        const pollTimer = setInterval(() => {
            if (Number.isFinite(expMs) && Date.now() >= expMs) {
                setPairInfo(null)
                return
            }
            void checkPairStatus({ silent: true })
        }, 5000)
        return () => {
            clearInterval(tickTimer)
            clearInterval(pollTimer)
        }
    }, [pairInfo, user?.mcVerified, checkPairStatus])

    const handleRequestLink = async () => {
        setBusy('link-req')
        try {
            const res = await postJson('/api/account/link/request', {})
            setPairInfo({ code: res.code, command: res.command, expiresAt: res.expiresAt })
            setPairNow(Date.now())
            onToast?.('Kode dibuat. Ketik perintah tersebut di dalam game.', 'info')
        } catch (err) {
            onToast?.(err.message || 'Gagal meminta kode verifikasi', 'error')
        } finally {
            setBusy('')
        }
    }

    const handleCopyPairCmd = async () => {
        if (!pairInfo?.command) return
        try {
            await navigator.clipboard.writeText(pairInfo.command)
            setCopiedCmd(true)
            if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
            copyTimerRef.current = setTimeout(() => setCopiedCmd(false), 1800)
        } catch (_) {
            onToast?.('Gagal menyalin perintah.', 'error')
        }
    }

    const pairRemainingSec = pairInfo?.expiresAt
        ? Math.max(0, Math.ceil((Date.parse(pairInfo.expiresAt) - pairNow) / 1000))
        : null

    if (!user) return null

    const handleChangeAuthMode = async (ev) => {
        ev.preventDefault()
        const pwErr = validatePasswordInput(authModePassword, { requiredOnly: true })
        if (pwErr) { setErrors((prev) => ({ ...prev, authModePassword: pwErr })); return }
        setBusy('auth')
        try {
            const res = await postJson('/api/account/mc-auth-mode', {
                mcAuthMode,
                currentPassword: authModePassword
            })
            setAuthModePassword('')
            setPwResetSeq((n) => n + 1)
            onUserUpdated?.(res.user)
            onToast?.(
                mcAuthMode === 'microsoft'
                    ? 'Mode Microsoft aktif. Hubungkan bot untuk login dengan kode.'
                    : 'Mode Offline aktif. Cache sesi Microsoft dihapus.',
                'info'
            )
        } catch (err) {
            onToast?.(err.message || 'Gagal mengganti mode autentikasi', 'error')
        } finally {
            setBusy('')
        }
    }

    const handleClearMsaCache = async (ev) => {
        ev.preventDefault()
        const pwErr = validatePasswordInput(cachePassword, { requiredOnly: true })
        if (pwErr) { setErrors((prev) => ({ ...prev, cachePassword: pwErr })); return }
        setBusy('cache')
        try {
            await deleteJson('/api/account/mc-auth-cache', { currentPassword: cachePassword })
            setCachePassword('')
            setPwResetSeq((n) => n + 1)
            onToast?.('Sesi Microsoft dihapus dan bot diputuskan.', 'info')
        } catch (err) {
            onToast?.(err.message || 'Gagal menghapus sesi Microsoft', 'error')
        } finally {
            setBusy('')
        }
    }

    const handleChangeMc = async (ev) => {
        ev.preventDefault()
        const normalizedMc = normalizeMcUsernameForPlatform(mcUsername, mcPlatform)
        const mcErr = validateMcUsernameInput(normalizedMc)
        const pwErr = validatePasswordInput(mcPassword, { requiredOnly: true })
        if (mcErr || pwErr) {
            setErrors((prev) => ({ ...prev, mcUsername: mcErr, mcPassword: pwErr }))
            return
        }
        setBusy('mc')
        try {
            const res = await postJson('/api/account/mc-username', { mcUsername: normalizedMc, currentPassword: mcPassword })
            setMcPassword('')
            setPwResetSeq((n) => n + 1)
            onUserUpdated?.(res.user)
            onToast?.(
                res.user.status === 'pending'
                    ? 'Username MC diperbarui. Akun kembali menunggu persetujuan admin.'
                    : 'Username MC diperbarui.',
                'info'
            )
        } catch (err) {
            onToast?.(err.message || 'Gagal memperbarui username MC', 'error')
        } finally {
            setBusy('')
        }
    }

    const handleChangePassword = async (ev) => {
        ev.preventDefault()
        const curErr = validatePasswordInput(curPassword, { requiredOnly: true })
        const newErr = validatePasswordInput(newPassword, { requiredOnly: false })
        if (curErr || newErr) {
            setErrors((prev) => ({ ...prev, curPassword: curErr, newPassword: newErr }))
            return
        }
        setBusy('pw')
        try {
            await postJson('/api/account/password', { currentPassword: curPassword, newPassword })
            setCurPassword('')
            setNewPassword('')
            setPwResetSeq((n) => n + 1)
            onToast?.('Kata sandi diperbarui. Sesi lain sudah dikeluarkan.', 'success')
        } catch (err) {
            onToast?.(err.message || 'Gagal mengganti kata sandi', 'error')
        } finally {
            setBusy('')
        }
    }

    const handleDelete = async (ev) => {
        ev.preventDefault()
        const pwErr = validatePasswordInput(delPassword, { requiredOnly: true })
        if (pwErr) { setErrors((prev) => ({ ...prev, delPassword: pwErr })); return }
        setBusy('del')
        try {
            await deleteJson('/api/account', { currentPassword: delPassword })
            setDelPassword('')
            onToast?.('Akun dihapus.', 'info')
            onDeleted?.()
        } catch (err) {
            onToast?.(err.message || 'Gagal menghapus akun', 'error')
        } finally {
            setBusy('')
        }
    }

    return (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 bg-[var(--ui-bg)]">
            <div className="max-w-2xl space-y-4">
                <Surface className="space-y-2.5">
                    <div className="flex flex-wrap items-center gap-3">
                        <div
                            aria-hidden="true"
                            className="w-10 h-10 rounded-lg bg-[var(--ui-hover)] border border-[var(--ui-border)] text-[var(--ui-text)] text-sm font-semibold flex items-center justify-center shrink-0 select-none"
                        >
                            {String(user.webUsername || '?').slice(0, 1).toUpperCase()}
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                                <h1 className="text-sm font-semibold text-[var(--ui-text)]">{user.webUsername}</h1>
                                <span className="text-[11px] text-[var(--ui-muted)]">
                                    {user.role === 'admin' ? 'Admin' : 'Pengguna'}
                                </span>
                            </div>
                            <div className="text-[11px] text-[var(--ui-muted)] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="num text-[var(--ui-text)]">{user.mcUsername || 'Belum ada username MC'}</span>
                                {user.mcUsername && user.mcVerified && (
                                    <span className="inline-flex items-center gap-1 text-[var(--ui-green)]">
                                        <CheckCircle2 size={13} strokeWidth={1.7} aria-hidden="true" />
                                        <span>Terverifikasi</span>
                                        {user.mcVerifiedAt && (
                                            <HelperTip
                                                label="Detail verifikasi akun"
                                                text={`Username Minecraft terverifikasi pada ${fmtDateTime(user.mcVerifiedAt)}.`}
                                            />
                                        )}
                                    </span>
                                )}
                                {user.mcUsername && !user.mcVerified && (
                                    <span className="text-[var(--ui-muted)]">Belum verifikasi</span>
                                )}
                            </div>
                        </div>
                        {user.status !== 'active' && (
                            <StatusBadge tone={statusTone(user.status)} className="ml-auto">
                                {statusLabel(user.status)}
                            </StatusBadge>
                        )}
                    </div>
                    {dataSource === 'bridge' && !bridgeOnline && (
                        <div role="status" className="text-[11px] text-[var(--ui-red)] border-t border-[var(--ui-border)]/70 pt-2">
                            Transaksi Otomatis sedang offline. Cek status koneksi di bar atas.
                        </div>
                    )}
                </Surface>

                {user.status !== 'active' && (
                    <div role="status" className="p-3.5 rounded-xl border border-[var(--ui-yellow)]/30 bg-[var(--ui-yellow)]/10 text-xs text-[var(--ui-yellow)] flex items-start gap-2.5">
                        <ShieldAlert size={16} strokeWidth={1.6} aria-hidden="true" className="shrink-0 mt-0.5" />
                        <span className="leading-relaxed">
                            Status akun kamu <strong>{statusLabel(user.status)}</strong>. Fitur pribadi (tas, transaksi, jobs, dan riwayat) masih terkunci sampai admin menyetujui akunmu.
                        </span>
                    </div>
                )}

                {bridgeLinkReady && user.mcUsername && !user.mcVerified && (
                    <Surface className="space-y-3 text-xs">
                        <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ui-text)]">
                                <Link2 size={15} strokeWidth={1.6} aria-hidden="true" className="text-[var(--ui-accent)]" />
                                <span>Verifikasi via Game</span>
                                <HelperTip
                                    label="Penjelasan verifikasi via game"
                                    text="Cukup masuk ke server Minecraft sekali dan ketik perintah verifikasi untuk membuktikan kepemilikan username. Setelah itu kamu bisa memakai web tanpa membuka game."
                                />
                            </div>
                            <div className="text-[11px] text-[var(--ui-muted)] leading-relaxed">
                                Tautkan username <strong>{user.mcUsername}</strong> agar akunmu tetap terverifikasi meski server restart.
                            </div>
                        </div>

                        {!pairInfo ? (
                            <Button
                                variant="primary"
                                size="md"
                                disabled={busy === 'link-req'}
                                onClick={handleRequestLink}
                            >
                                {busy === 'link-req' ? 'Meminta Kode...' : 'Minta Kode Verifikasi'}
                            </Button>
                        ) : (
                            <div className="space-y-2.5">
                                <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg bg-[var(--ui-bg)]">
                                    <code className="num text-xs font-semibold text-[var(--ui-text)] flex-1 min-w-[160px] break-all">
                                        {pairInfo.command}
                                    </code>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        onClick={handleCopyPairCmd}
                                    >
                                        {copiedCmd ? <Check size={14} strokeWidth={1.8} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.6} aria-hidden="true" />}
                                        <span>{copiedCmd ? 'Disalin' : 'Salin'}</span>
                                    </Button>
                                </div>
                                <div className="flex flex-wrap items-center gap-2.5">
                                    <Button
                                        variant="primary"
                                        size="sm"
                                        disabled={busy === 'link-check'}
                                        onClick={() => checkPairStatus({ silent: false })}
                                    >
                                        {busy === 'link-check' ? 'Mengecek...' : 'Cek Status'}
                                    </Button>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        disabled={busy === 'link-req'}
                                        onClick={handleRequestLink}
                                    >
                                        Kode Baru
                                    </Button>
                                    {pairRemainingSec != null && (
                                        <span className="num text-[11px] text-[var(--ui-muted)] ml-auto">
                                            Sisa {Math.floor(pairRemainingSec / 60)}:{String(pairRemainingSec % 60).padStart(2, '0')}
                                        </span>
                                    )}
                                </div>
                            </div>
                        )}
                    </Surface>
                )}

                <Surface as="form" noValidate onSubmit={handleChangeMc} className="space-y-3 text-xs">
                    <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5">
                            <h2 className="text-sm font-semibold text-[var(--ui-text)]">Username Minecraft</h2>
                            {dataSource === 'bridge' && (
                                <HelperTip
                                    label="Info Transaksi Otomatis"
                                    text="Koneksi langsung (Bridge) ke plugin toko server untuk beli, jual, dan cek tas tanpa bot manual."
                                />
                            )}
                        </div>
                        <div className="text-[11px] text-[var(--ui-muted)]">
                            {user.role !== 'admin'
                                ? 'Mengubah username MC akan mengembalikan status ke Menunggu persetujuan admin.'
                                : 'Pilih perangkat lalu masukkan username Minecraft tanpa spasi.'}
                        </div>
                    </div>
                    <PlatformSelector
                        value={mcPlatform}
                        onChange={(next) => {
                            setMcPlatform(next)
                            setMcUsername((prev) => String(prev || '').replace(/^\.+/, ''))
                            clearErr('mcUsername')
                        }}
                        compact
                        label="Perangkat Minecraft"
                        ariaLabel="Pilih perangkat untuk username Minecraft"
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <label className="block space-y-1">
                            <span className="text-[11px] text-[var(--ui-muted)]">
                                {mcPlatform === 'bedrock' ? 'Gamertag Android baru' : 'Username Java baru'}
                            </span>
                            <div className={`flex items-stretch rounded-lg bg-[var(--ui-bg)] border overflow-hidden focus-within:border-[var(--ui-accent)] ${errors.mcUsername ? 'border-[var(--ui-red)]/70' : 'border-[var(--ui-border)]'}`}>
                                {mcPlatform === 'bedrock' && (
                                    <span
                                        aria-hidden="true"
                                        className="px-3 flex items-center justify-center bg-[var(--ui-hover)] border-r border-[var(--ui-border)] num font-semibold text-[var(--ui-accent)] text-sm select-none"
                                    >
                                        .
                                    </span>
                                )}
                                <input
                                    type="text"
                                    required
                                    autoCapitalize="none"
                                    autoCorrect="off"
                                    spellCheck={false}
                                    value={mcUsername}
                                    onChange={(e) => {
                                        const v = mcPlatform === 'bedrock' ? e.target.value.replace(/^\.+/, '') : e.target.value
                                        setMcUsername(v)
                                        clearErr('mcUsername')
                                    }}
                                    placeholder={mcPlatform === 'bedrock' ? 'BedrockUser' : 'Pemain_1'}
                                    aria-invalid={errors.mcUsername ? 'true' : undefined}
                                    aria-describedby={errors.mcUsername ? `${formId}-mc-err` : undefined}
                                    className="w-full h-11 sm:h-9 px-3 bg-transparent text-xs text-[var(--ui-text)] focus:outline-none"
                                />
                            </div>
                            {errors.mcUsername && (
                                <span id={`${formId}-mc-err`} role="alert" className="block text-[11px] text-[var(--ui-red)]">
                                    {errors.mcUsername}
                                </span>
                            )}
                        </label>
                        <label className="block space-y-1">
                            <span className="text-[11px] text-[var(--ui-muted)]">Kata sandi saat ini</span>
                            <PasswordInput
                                required
                                autoComplete="current-password"
                                value={mcPassword}
                                onChange={(e) => { setMcPassword(e.target.value); clearErr('mcPassword') }}
                                placeholder="Konfirmasi kata sandi"
                                error={Boolean(errors.mcPassword)}
                                describedBy={errors.mcPassword ? `${formId}-mc-pw-err` : undefined}
                                resetKey={`${user.id}-${pwResetSeq}`}
                            />
                            {errors.mcPassword && (
                                <span id={`${formId}-mc-pw-err`} role="alert" className="block text-[11px] text-[var(--ui-red)]">
                                    {errors.mcPassword}
                                </span>
                            )}
                        </label>
                    </div>
                    <Button
                        type="submit"
                        variant="primary"
                        size="md"
                        disabled={busy === 'mc'}
                    >
                        {busy === 'mc' ? 'Menyimpan...' : 'Simpan Username MC'}
                    </Button>
                </Surface>

                {showLegacyBotAuth && (
                <Surface as="form" noValidate onSubmit={handleChangeAuthMode} className="space-y-3 text-xs">
                    <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5">
                            <h2 className="text-sm font-semibold text-[var(--ui-text)]">Mode Login Minecraft</h2>
                            <HelperTip
                                label="Penjelasan mode login Minecraft"
                                text="Server online-mode=true wajib memakai akun Microsoft Java berlisensi. Akun offline dan Bedrock (.) hanya berjalan di server offline/Floodgate."
                            />
                        </div>
                        <div className="text-[11px] text-[var(--ui-muted)]">
                            {microsoftAuthEnabled
                                ? 'Mengganti mode akan memutuskan bot dan menghapus cache sesi Microsoft lama.'
                                : 'Mode Microsoft belum diaktifkan oleh admin.'}
                        </div>
                    </div>
                    <SegmentedTabs
                        fullWidth
                        ariaLabel="Pilih mode login Minecraft"
                        value={mcAuthMode}
                        onChange={(next) => {
                            if (next === 'microsoft' && !microsoftAuthEnabled) return
                            setMcAuthMode(next)
                        }}
                        items={[
                            { id: 'offline', label: 'Offline' },
                            { id: 'microsoft', label: microsoftAuthEnabled ? 'Microsoft' : 'Microsoft (Nonaktif)' }
                        ]}
                    />
                    <div className="flex flex-wrap items-end gap-2.5">
                        <label className="block flex-1 min-w-[180px] space-y-1">
                            <span className="text-[11px] text-[var(--ui-muted)]">Kata sandi saat ini</span>
                            <PasswordInput
                                required
                                autoComplete="current-password"
                                value={authModePassword}
                                onChange={(e) => { setAuthModePassword(e.target.value); clearErr('authModePassword') }}
                                placeholder="Konfirmasi kata sandi"
                                error={Boolean(errors.authModePassword)}
                                describedBy={errors.authModePassword ? `${formId}-auth-pw-err` : undefined}
                                resetKey={`${user.id}-${pwResetSeq}`}
                            />
                            {errors.authModePassword && (
                                <span id={`${formId}-auth-pw-err`} role="alert" className="block text-[11px] text-[var(--ui-red)]">
                                    {errors.authModePassword}
                                </span>
                            )}
                        </label>
                        <Button
                            type="submit"
                            variant="primary"
                            size="md"
                            disabled={busy === 'auth' || (mcAuthMode === 'microsoft' && !microsoftAuthEnabled)}
                        >
                            {busy === 'auth' ? 'Menyimpan...' : 'Simpan Mode'}
                        </Button>
                    </div>
                </Surface>
                )}

                {showLegacyBotAuth && user.mcAuthMode === 'microsoft' && (
                    <Surface as="form" noValidate onSubmit={handleClearMsaCache} className="space-y-3 text-xs">
                        <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ui-text)]">
                                <KeyRound size={15} strokeWidth={1.6} aria-hidden="true" className="text-[var(--ui-muted)]" />
                                <span>Hapus Sesi Microsoft</span>
                            </div>
                            <div className="text-[11px] text-[var(--ui-muted)] leading-relaxed">
                                Memutus bot aktif dan menghapus cache token login Microsoft. Koneksi berikutnya akan meminta kode verifikasi baru.
                            </div>
                        </div>
                        <div className="flex flex-wrap items-end gap-2.5">
                            <label className="block flex-1 min-w-[180px] space-y-1">
                                <span className="text-[11px] text-[var(--ui-muted)]">Kata sandi saat ini</span>
                                <PasswordInput
                                    required
                                    autoComplete="current-password"
                                    value={cachePassword}
                                    onChange={(e) => { setCachePassword(e.target.value); clearErr('cachePassword') }}
                                    placeholder="Konfirmasi kata sandi"
                                    error={Boolean(errors.cachePassword)}
                                    describedBy={errors.cachePassword ? `${formId}-cache-pw-err` : undefined}
                                    resetKey={`${user.id}-${pwResetSeq}`}
                                />
                                {errors.cachePassword && (
                                    <span id={`${formId}-cache-pw-err`} role="alert" className="block text-[11px] text-[var(--ui-red)]">
                                        {errors.cachePassword}
                                    </span>
                                )}
                            </label>
                            <Button
                                type="submit"
                                variant="secondary"
                                size="md"
                                disabled={busy === 'cache'}
                            >
                                {busy === 'cache' ? 'Menghapus...' : 'Hapus Cache Sesi'}
                            </Button>
                        </div>
                    </Surface>
                )}

                <Surface as="form" noValidate onSubmit={handleChangePassword} className="space-y-3 text-xs">
                    <h2 className="text-sm font-semibold text-[var(--ui-text)]">Ganti Kata Sandi</h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <label className="block space-y-1">
                            <span className="text-[11px] text-[var(--ui-muted)]">Kata sandi saat ini</span>
                            <PasswordInput
                                required
                                autoComplete="current-password"
                                value={curPassword}
                                onChange={(e) => { setCurPassword(e.target.value); clearErr('curPassword') }}
                                placeholder="Kata sandi lama"
                                error={Boolean(errors.curPassword)}
                                describedBy={errors.curPassword ? `${formId}-cur-pw-err` : undefined}
                                resetKey={`${user.id}-${pwResetSeq}`}
                            />
                            {errors.curPassword && (
                                <span id={`${formId}-cur-pw-err`} role="alert" className="block text-[11px] text-[var(--ui-red)]">
                                    {errors.curPassword}
                                </span>
                            )}
                        </label>
                        <label className="block space-y-1">
                            <span className="text-[11px] text-[var(--ui-muted)]">Kata sandi baru</span>
                            <PasswordInput
                                required
                                minLength={MIN_PASSWORD_LEN}
                                maxLength={MAX_PASSWORD_LEN}
                                autoComplete="new-password"
                                value={newPassword}
                                onChange={(e) => { setNewPassword(e.target.value); clearErr('newPassword') }}
                                placeholder="Minimal 8 karakter"
                                error={Boolean(errors.newPassword)}
                                describedBy={errors.newPassword ? `${formId}-new-pw-err` : undefined}
                                resetKey={`${user.id}-${pwResetSeq}`}
                            />
                            {errors.newPassword && (
                                <span id={`${formId}-new-pw-err`} role="alert" className="block text-[11px] text-[var(--ui-red)]">
                                    {errors.newPassword}
                                </span>
                            )}
                        </label>
                    </div>
                    <Button
                        type="submit"
                        variant="secondary"
                        size="md"
                        disabled={busy === 'pw'}
                    >
                        {busy === 'pw' ? 'Menyimpan...' : 'Perbarui Kata Sandi'}
                    </Button>
                </Surface>

                {user.role !== 'admin' && (
                    <form noValidate onSubmit={handleDelete} className="pt-5 mt-2 border-t border-[var(--ui-border)] space-y-3 text-xs">
                        <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5 text-sm font-medium text-[var(--ui-muted)]">
                                <Trash2 size={14} strokeWidth={1.6} aria-hidden="true" className="text-[var(--ui-red)]" />
                                <span className="text-[var(--ui-text)]">Hapus Akun</span>
                            </div>
                            <div className="text-[11px] text-[var(--ui-muted)] leading-relaxed">
                                Memutuskan sesi aktif dan menghapus data pribadimu secara permanen.
                            </div>
                        </div>
                        <div className="flex flex-wrap items-end gap-2.5">
                            <label className="block flex-1 min-w-[180px] space-y-1">
                                <span className="text-[11px] text-[var(--ui-muted)]">Kata sandi saat ini</span>
                                <PasswordInput
                                    required
                                    autoComplete="current-password"
                                    value={delPassword}
                                    onChange={(e) => { setDelPassword(e.target.value); clearErr('delPassword') }}
                                    placeholder="Konfirmasi untuk hapus"
                                    error={Boolean(errors.delPassword)}
                                    describedBy={errors.delPassword ? `${formId}-del-pw-err` : undefined}
                                    resetKey={`${user.id}-${pwResetSeq}`}
                                />
                                {errors.delPassword && (
                                    <span id={`${formId}-del-pw-err`} role="alert" className="block text-[11px] text-[var(--ui-red)]">
                                        {errors.delPassword}
                                    </span>
                                )}
                            </label>
                            <Button
                                type="submit"
                                variant="danger"
                                size="md"
                                disabled={busy === 'del'}
                            >
                                {busy === 'del' ? 'Menghapus...' : 'Hapus Akun Saya'}
                            </Button>
                        </div>
                    </form>
                )}
            </div>
        </div>
    )
}
