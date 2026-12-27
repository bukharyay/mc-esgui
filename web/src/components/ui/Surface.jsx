export function Surface({
    as: Tag = 'div',
    bordered = true,
    padded = true,
    className = '',
    children,
    ...rest
}) {
    return (
        <Tag
            className={`rounded-xl bg-[var(--ui-surface)] ${bordered ? 'border border-[var(--ui-border)]' : ''} ${padded ? 'p-3.5 sm:p-4' : ''} ${className}`}
            {...rest}
        >
            {children}
        </Tag>
    )
}
