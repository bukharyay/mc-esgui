import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
    <StrictMode>
        <App />
    </StrictMode>
)

if (typeof window !== 'undefined') {
    window.addEventListener('vite:preloadError', (ev) => {
        try {
            const key = 'mc_esgui_chunk_reload'
            const last = Number(sessionStorage.getItem(key) || 0)
            if (Date.now() - last > 30000) {
                ev.preventDefault()
                sessionStorage.setItem(key, String(Date.now()))
                window.location.reload()
            }
        } catch (_) {}
    })
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch(() => {})
    })
}
