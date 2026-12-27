import { useId } from 'react'
import { getInputClass, getSelectClass } from './buttonStyles.js'

export function Input({ error = false, inputSize = 'md', className = '', ...rest }) {
    return (
        <input
            aria-invalid={error ? 'true' : rest['aria-invalid']}
            className={getInputClass({ error, size: inputSize, className })}
            {...rest}
        />
    )
}

export function Select({ selectSize = 'sm', className = '', children, ...rest }) {
    return (
        <select
            className={getSelectClass({ size: selectSize, className })}
            {...rest}
        >
            {children}
        </select>
    )
}

export function Field({
    label,
    help,
    error,
    id,
    htmlFor,
    children,
    className = ''
}) {
    const autoId = useId()
    const controlId = htmlFor || id || autoId
    const helpId = `${controlId}-help`
    const errorId = `${controlId}-err`
    const describedBy = [help ? helpId : '', error ? errorId : ''].filter(Boolean).join(' ') || undefined
    const rendered = typeof children === 'function'
        ? children({ id: controlId, helpId, errorId, describedBy, error: Boolean(error) })
        : children

    return (
        <div className={`space-y-1.5 ${className}`.trim()}>
            {label && (
                <label htmlFor={controlId} className="block text-[11px] font-medium text-[var(--ui-muted)]">
                    {label}
                </label>
            )}
            {rendered}
            {help && (
                <span id={helpId} className="block text-[11px] text-[var(--ui-muted)]">
                    {help}
                </span>
            )}
            {error && (
                <span id={errorId} role="alert" className="block text-[11px] text-[var(--ui-red)]">
                    {error}
                </span>
            )}
        </div>
    )
}
