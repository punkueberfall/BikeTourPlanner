import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

// same-origin path to BRouter (and optional local sync server): no CORS, works from any host name
const proxy = {
    '/brouter': { target: process.env.BROUTER_URL ?? 'http://localhost:17777', changeOrigin: true },
    ...(process.env.SYNC_URL ? { '/api': { target: process.env.SYNC_URL, changeOrigin: true } } : {}),
}

export default defineConfig({
    base: process.env.VITE_BASE_PATH ?? '/',
    server: { port: Number(process.env.PORT ?? 3000), strictPort: true, proxy },
    preview: { port: Number(process.env.PORT ?? 3000), strictPort: true, proxy },
    worker: { format: 'es' },
    // MapLibre alone is about 1 MB; it loads separately and is cached by the service worker
    build: { chunkSizeWarningLimit: 1200 },
    plugins: [
        react(),
        VitePWA({
            disable: process.env.VITE_DEMO_MODE === '1',
            registerType: 'prompt',
            useCredentials: true, // a login in front of the app also guards the manifest
            includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'theme.js'],
            manifest: {
                id: '/',
                name: 'BikeTourPlanner',
                short_name: 'BikeTour',
                description: 'Linie zeichnen, Radroute bekommen: Touren planen, vergleichen und auswerten.',
                lang: 'de',
                display: 'standalone',
                start_url: '/',
                background_color: '#1b3842',
                theme_color: '#0d3b45',
                categories: ['navigation', 'sports', 'travel'],
                icons: [
                    { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
                    { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
                    { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
                ],
                shortcuts: [
                    { name: 'Strecke planen', url: '/#/' },
                    { name: 'Meine Touren', url: '/#/touren' },
                    { name: 'Statistik', url: '/#/statistik' },
                ],
            },
            workbox: {
                globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
                maximumFileSizeToCacheInBytes: 3_000_000,
                navigateFallbackDenylist: [/^\/brouter/, /^\/api\//, /^\/cdn-cgi\//],
                runtimeCaching: [
                    {
                        // map style, tiles, glyphs and hillshade that were viewed once stay available offline
                        urlPattern: ({ url }) =>
                            url.hostname === 'tiles.openfreemap.org' || url.pathname.includes('/terrarium/'),
                        handler: 'StaleWhileRevalidate',
                        options: {
                            cacheName: 'map',
                            expiration: { maxEntries: 3000, maxAgeSeconds: 60 * 24 * 3600, purgeOnQuotaError: true },
                            cacheableResponse: { statuses: [200] },
                        },
                    },
                ],
            },
        }),
    ],
    test: { environment: 'node' },
})
