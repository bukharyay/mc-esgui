import { useEffect, useRef, useState } from 'react'
import { Send } from 'lucide-react'
import { EmptyState } from '../components/ui/index.js'
import { fmtTime } from '../format.js'

const MAX_HISTORY = 50
const QUICK_COMMANDS = [
    '/bal',
    '/baltop',
    '/jobs stats',
    '/jobs limit',
    '/jobs info miner',
    '/jobs info crafter'
]

export function ChatView({ messages = [], mcState, syncRunning, backendOffline, onSend }) {
    const [draft, setDraft] = useState('')
    const [history, setHistory] = useState([])
    const [histIdx, setHistIdx] = useState(-1)
    const [sending, setSending] = useState(false)
    const [tabCycle, setTabCycle] = useState({ prefix: '', matches: [], idx: -1 })
    const endRef = useRef(null)
    const inputRef = useRef(null)
    const draftRef = useRef('')
    const acSeqRef = useRef(0)
    const acAbortRef = useRef(null)

    draftRef.current = draft

    const cancelAutocomplete = () => {
        acSeqRef.current += 1
        if (acAbortRef.current) {
            acAbortRef.current.abort()
            acAbortRef.current = null
        }
    }

    useEffect(() => () => cancelAutocomplete(), [])

    const isOnline = mcState?.status === 'online'
    const lockedCommands = Boolean(syncRunning || mcState?.busy)

    useEffect(() => {
        endRef.current?.scrollIntoView({ block: 'end' })
    }, [messages])

    const handleSubmit = async (ev) => {
        ev.preventDefault()
        cancelAutocomplete()
        const msg = draft.trim()
        if (!msg || sending) return
        setSending(true)
        const ok = await onSend(msg)
        setSending(false)
        if (ok) {
            setHistory((prev) => [msg, ...prev.filter((x) => x !== msg)].slice(0, MAX_HISTORY))
            setHistIdx(-1)
            setTabCycle({ prefix: '', matches: [], idx: -1 })
            setDraft('')
        }
    }

    const handleQuickCommand = (cmd) => {
        cancelAutocomplete()
        setDraft(cmd)
        setHistIdx(-1)
        setTabCycle({ prefix: '', matches: [], idx: -1 })
        inputRef.current?.focus()
    }

    const handleKeyDown = async (ev) => {
        if (ev.key === 'Tab') {
            ev.preventDefault()
            const cur = draftRef.current
            const continuing = tabCycle.matches.length > 0 && tabCycle.matches[tabCycle.idx] === cur
            if (continuing) {
                const nextIdx = (tabCycle.idx + 1) % tabCycle.matches.length
                setTabCycle({ ...tabCycle, idx: nextIdx })
                setDraft(tabCycle.matches[nextIdx])
                setHistIdx(-1)
                return
            }

            cancelAutocomplete()
            const seq = acSeqRef.current
            let matches = []
            if (isOnline && !backendOffline && !lockedCommands && cur.startsWith('/')) {
                const controller = new AbortController()
                acAbortRef.current = controller
                try {
                    const res = await fetch(`/api/commands/complete?prefix=${encodeURIComponent(cur)}`, {
                        signal: controller.signal
                    })
                    if (res.ok) {
                        const data = await res.json()
                        if (Array.isArray(data?.matches) && data.matches.length > 0) {
                            matches = data.matches
                        }
                    }
                } catch (err) {
                    if (err?.name === 'AbortError') return
                } finally {
                    if (acAbortRef.current === controller) acAbortRef.current = null
                }
            }

            if (seq !== acSeqRef.current || draftRef.current !== cur) return

            if (matches.length === 0) {
                const candidates = []
                const seen = new Set()
                for (const c of [...QUICK_COMMANDS, ...history]) {
                    const key = c.toLowerCase()
                    if (seen.has(key)) continue
                    seen.add(key)
                    candidates.push(c)
                }
                const prefix = cur.trim().toLowerCase()
                matches = prefix
                    ? candidates.filter((c) => c.toLowerCase().startsWith(prefix))
                    : QUICK_COMMANDS.slice()
            }
            if (matches.length === 0) return
            setTabCycle({ prefix: cur, matches, idx: 0 })
            setDraft(matches[0])
            setHistIdx(-1)
            return
        }
        if (ev.key === 'ArrowUp') {
            if (history.length === 0) return
            ev.preventDefault()
            const nextIdx = Math.min(history.length - 1, histIdx + 1)
            setHistIdx(nextIdx)
            setTabCycle({ prefix: '', matches: [], idx: -1 })
            setDraft(history[nextIdx])
        } else if (ev.key === 'ArrowDown') {
            if (histIdx < 0) return
            ev.preventDefault()
            const nextIdx = histIdx - 1
            setHistIdx(nextIdx)
            setTabCycle({ prefix: '', matches: [], idx: -1 })
            setDraft(nextIdx < 0 ? '' : history[nextIdx])
        }
    }

    return (
        <div className="flex flex-col flex-1 min-h-0 bg-[var(--ui-bg)]">
            <div
                className="shrink-0 px-3 bg-[var(--ui-surface)] border-b border-[var(--ui-border)] flex items-center justify-between text-xs"
                style={{ height: 'var(--ui-subbar-h)', minHeight: 'var(--ui-subbar-h)' }}
            >
                <span className="text-[var(--ui-muted)]">Chat & Perintah Server</span>
                <span className="num text-[11px] text-[var(--ui-muted)]">{messages.length} pesan</span>
            </div>

            {lockedCommands && (
                <div className="shrink-0 mx-3 mt-2 px-3 py-2 rounded-xl border border-[var(--ui-yellow)]/30 bg-[var(--ui-yellow)]/10 text-[var(--ui-yellow)] text-xs">
                    Sinkronisasi sedang berjalan: perintah / dikunci sementara.
                </div>
            )}

            <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-1 font-mono text-xs">
                {messages.length === 0 ? (
                    <EmptyState
                        title="Belum ada pesan"
                        description={isOnline ? 'Kirim pesan atau pilih perintah cepat di bawah.' : 'Hubungkan bot terlebih dahulu untuk mengirim chat.'}
                        className="font-sans"
                    />
                ) : messages.map((m, idx) => {
                    const cls = m.kind === 'self'
                        ? 'text-[var(--ui-accent)]'
                        : m.kind === 'system'
                            ? 'text-[var(--ui-yellow)]'
                            : 'text-[var(--ui-text)]'
                    return (
                        <div key={idx} className="flex items-start gap-2 leading-5">
                            <span className="num text-[11px] text-[var(--ui-muted)] shrink-0">
                                {fmtTime(m.time)}
                            </span>
                            <span className={`${cls} break-words whitespace-pre-wrap`}>{m.text}</span>
                        </div>
                    )
                })}
                <div ref={endRef} />
            </div>

            <div className="shrink-0 px-3 pt-2 pb-1.5 bg-[var(--ui-surface)] border-t border-[var(--ui-border)] flex flex-nowrap items-center gap-1.5 overflow-x-auto">
                <span className="text-[11px] text-[var(--ui-muted)] pr-0.5 shrink-0">Cepat:</span>
                {QUICK_COMMANDS.map((cmd) => (
                    <button
                        key={cmd}
                        type="button"
                        disabled={!isOnline || backendOffline || lockedCommands}
                        onClick={() => handleQuickCommand(cmd)}
                        className="h-8 md:h-7 px-2.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-bg)] text-[11px] text-[var(--ui-muted)] hover:text-[var(--ui-accent)] hover:bg-[var(--ui-hover)] num shrink-0 disabled:opacity-40 transition-colors"
                    >
                        {cmd}
                    </button>
                ))}
            </div>

            <form
                onSubmit={handleSubmit}
                className="shrink-0 px-3 pb-2.5 pt-1 bg-[var(--ui-surface)] flex items-center gap-2"
            >
                <input
                    ref={inputRef}
                    type="text"
                    value={draft}
                    onChange={(e) => {
                        cancelAutocomplete()
                        setDraft(e.target.value)
                        setHistIdx(-1)
                        setTabCycle({ prefix: '', matches: [], idx: -1 })
                    }}
                    onKeyDown={handleKeyDown}
                    disabled={!isOnline || backendOffline}
                    aria-label="Kirim pesan atau perintah server"
                    placeholder={!isOnline ? 'Hubungkan bot untuk kirim chat...' : 'Ketik pesan atau /perintah (Tab lengkapi)...'}
                    className="h-10 sm:h-9 px-3 flex-1 min-w-0 bg-[var(--ui-bg)] border border-[var(--ui-border)] rounded-lg text-xs num text-[var(--ui-text)] placeholder:text-[var(--ui-muted)]"
                />
                <button
                    type="submit"
                    disabled={!isOnline || backendOffline || sending || !draft.trim() || (lockedCommands && draft.trim().startsWith('/'))}
                    className="h-10 sm:h-9 px-3.5 rounded-lg bg-[var(--ui-accent)] text-[var(--ui-on-accent)] text-xs font-semibold inline-flex items-center gap-1.5 hover:brightness-105 disabled:opacity-40 transition shrink-0"
                >
                    <Send size={13} strokeWidth={1.7} aria-hidden="true" />
                    <span>Kirim</span>
                </button>
            </form>
        </div>
    )
}
