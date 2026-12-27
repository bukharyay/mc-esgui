import { useInput, useStdin } from 'ink'

export function useSafeInput(handler, options = {}) {
    const { isRawModeSupported } = useStdin()
    const isActive = Boolean(isRawModeSupported) && (options.isActive ?? true)
    useInput(handler, { ...options, isActive })
}
