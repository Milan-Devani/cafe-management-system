import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

const apiTarget = `http://127.0.0.1:${process.env.CAFE_API_PORT || '5000'}`

export default defineConfig(({ mode }) => {
  const origin = loadEnv(mode, process.cwd()).VITE_API_ORIGIN?.replace(/\/$/, '')
  const remoteMenu = origin
    ? new RegExp(`^${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/api/public/menu(?:\\?|$)`)
    : undefined
  return {
  plugins: [
    react(),
    tailwind(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Service Café Workspace',
        short_name: 'Service',
        start_url: '/',
        display: 'standalone',
        background_color: '#f7f5f0',
        theme_color: '#f7f5f0',
        icons: [{ src: '/mark.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2,svg}'],
        navigateFallbackDenylist: [/^\/api\//, /^\/socket\.io\//],
        runtimeCaching: [{
          urlPattern: remoteMenu ?? (({ url, sameOrigin }) => sameOrigin && url.pathname === '/api/public/menu'),
          handler: 'NetworkFirst',
          options: {
            cacheName: 'public-cafe-menu',
            cacheableResponse: { statuses: [200] },
            expiration: { maxAgeSeconds: 900, maxEntries: 12 },
          },
        }, {
          urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/menu/') && url.pathname.endsWith('.webp'),
          handler: 'CacheFirst',
          options: { cacheName: 'menu-photos', expiration: { maxAgeSeconds: 604800, maxEntries: 48 } },
        }],
      },
    }),
  ],
  server: {
    proxy: {
      '/api': apiTarget,
      '/socket.io': { target: apiTarget, ws: true },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react-runtime'
        },
      },
    },
  },
  }
})
