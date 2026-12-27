import { useEffect, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'

const DEFAULT_INPUT_CLASS = 'w-full h-11 sm:h-9 pl-3 pr-12 sm:pr-11 rounded-lg bg-[var(--ui-bg)] border text-[var(--ui-text)] text-xs focus:border-[var(--ui-accent)]'

export function PasswordInput({
    value,
    onChange,
    inputRef,
    id,
    name,
    placeholder,
    autoComplete,
    required = false,
    minLength,
    maxLength,
    error = false,
    describedBy,
    inputClassName = '',
    disabled = false,
    resetKey
}) {
    const [visible, setVisible] = useState(false)

    useEffect(() => {
        setVisible(false)
    }, [resetKey])

    const borderClass = error ? 'border-[var(--ui-red)]/70' : 'border-[var(--ui-border)]'

    return (
        <div className="relative">
            <input
                ref={inputRef}
                id={id}
                name={name}
                type={visible ? 'text' : 'password'}
                required={required}
                minLength={minLength}
                maxLength={maxLength}
                autoComplete={autoComplete}
                value={value}
                onChange={onChange}
                placeholder={placeholder}
                disabled={disabled}
                aria-invalid={error ? 'true' : undefined}
                aria-describedby={describedBy || undefined}
                className={`${DEFAULT_INPUT_CLASS} ${borderClass} ${inputClassName}`.trim()}
            />
            <button
                type="button"
                disabled={disabled}
                onClick={() => setVisible((v) => !v)}
                aria-label={visible ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                aria-pressed={visible}
                className="absolute right-0.5 top-1/2 -translate-y-1/2 w-10 h-10 sm:w-8 sm:h-8 rounded-md flex items-center justify-center text-[var(--ui-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-hover)] disabled:opacity-50 transition-colors"
            >
                {visible
                    ? <EyeOff size={15} strokeWidth={1.6} aria-hidden="true" />
                    : <Eye size={15} strokeWidth={1.6} aria-hidden="true" />}
            </button>
        </div>
    )
}
