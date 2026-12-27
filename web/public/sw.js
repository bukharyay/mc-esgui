const CACHE_NAME = 'mc-esgui-shell-v7'
const ICON_CACHE = 'mc-esgui-icons-v3'
const ICON_SOURCES = [
    { host: 'api.minecraftitems.xyz', prefix: '/api/item/' },
    { host: 'cdn.jsdelivr.net', prefix: '/gh/InventivetalentDev/minecraft-assets@26.3/assets/minecraft/textures/' }
]

function isIconRequest(url) {
    return ICON_SOURCES.some((src) => url.hostname === src.host && url.pathname.startsWith(src.prefix))
}

function isNoStoreResponse(res) {
    return String(res?.headers?.get('cache-control') || '').toLowerCase().includes('no-store')
}

const SHELL_ASSETS = [
    '/',
    '/manifest.webmanifest',
    '/icon.svg',
    '/icon-192.png',
    '/icon-512.png',
    '/apple-touch-icon.png'
]

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
    )
})

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(keys.filter((k) => k !== CACHE_NAME && k !== ICON_CACHE).map((k) => caches.delete(k)))
        ).then(() => self.clients.claim())
    )
})

self.addEventListener('fetch', (event) => {
    const req = event.request
    if (req.method !== 'GET') return

    const url = new URL(req.url)
    if (isIconRequest(url)) {
        event.respondWith(
            caches.open(ICON_CACHE).then(async (cache) => {
                const hit = await cache.match(req)
                if (hit) return hit
                try {
                    const res = await fetch(req)
                    if (res && (res.ok || res.type === 'opaque')) {
                        const copy = res.clone()
                        event.waitUntil(cache.put(req, copy).catch(() => {}))
                    }
                    return res
                } catch (_) {
                    return Response.error()
                }
            })
        )
        return
    }
    if (url.origin !== self.location.origin) return
    if (url.pathname.startsWith('/api/') || url.pathname === '/sw.js') return

    if (req.mode === 'navigate') {
        event.respondWith(
            fetch(req)
                .then((res) => {
                    if (res && res.ok && !isNoStoreResponse(res)) {
                        const copy = res.clone()
                        event.waitUntil(caches.open(CACHE_NAME).then((c) => c.put('/', copy)).catch(() => {}))
                    }
                    return res
                })
                .catch(async () => (await caches.match('/')) || Response.error())
        )
        return
    }

    event.respondWith(
        caches.match(req).then((cached) => {
            const network = fetch(req)
                .then((res) => {
                    const ct = (res?.headers?.get('content-type') || '').toLowerCase()
                    if (res && res.ok && !ct.includes('text/html') && !isNoStoreResponse(res)) {
                        const copy = res.clone()
                        event.waitUntil(caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {}))
                    }
                    return res
                })
                .catch(() => cached || Response.error())
            if (cached) {
                event.waitUntil(network)
                return cached
            }
            return network
        })
    )
})
