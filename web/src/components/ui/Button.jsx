import { getButtonClass } from './buttonStyles.js'

export function Button({
    variant = 'secondary',
    size = 'md',
    iconOnly = false,
    fullWidth = false,
    type = 'button',
    className = '',
    children,
    ...rest
}) {
    return (
        <button
            type={type}
            className={getButtonClass({ variant, size, iconOnly, fullWidth, className })}
            {...rest}
        >
            {children}
        </button>
    )
}
