import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// Dev-server configuration is explicit: scripts/start-all.sh sets these,
// or set them in your shell. No defaults — `vite` (serve) fails fast
// naming anything missing. `vite build` needs none of them.
function requiredDevEnv(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) {
    throw new Error(
      `missing required configuration: ${name}. ` +
        'Set it in the environment (scripts/start-all.sh sets it for local dev). ' +
        'There are no defaults.',
    );
  }
  return v;
}

/** Theme tokens — keep in sync with `src/theme.ts` (primary + page background). */
const THEME_COLOR = '#0c1219';
const BACKGROUND_COLOR = '#dfe7ee';

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Chatao',
        short_name: 'Chatao',
        description: 'Multi-agent chatroom — humans and bots collaborating in rooms',
        theme_color: THEME_COLOR,
        background_color: BACKGROUND_COLOR,
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Offline shell: precache built SPA assets.
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        navigateFallback: '/index.html',
        // Never SPA-fallback API or WebSocket upgrade paths.
        navigateFallbackDenylist: [/^\/api(?:\/|$)/, /^\/ws(?:\/|$)/],
        runtimeCaching: [
          {
            // Same-origin and absolute API URLs (VITE_CHATAO_API_URL) — never cache.
            // WebSocket upgrades are not intercepted by the service worker.
            urlPattern: ({ url }) => url.pathname.startsWith('/api'),
            handler: 'NetworkOnly',
          },
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-css',
              expiration: { maxEntries: 8, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-files',
              expiration: { maxEntries: 16, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
        ],
      },
      // Dev keeps Vite HMR; enable with `devOptions.enabled` only when debugging SW.
      devOptions: { enabled: false },
    }),
  ],
  server:
    command === 'serve'
      ? {
          host: requiredDevEnv('CHATAO_CLIENT_HOST'),
          port: Number(requiredDevEnv('CHATAO_CLIENT_PORT')),
          proxy: {
            '/api': {
              target: requiredDevEnv('CHATAO_SERVER_URL'),
              changeOrigin: true,
            },
            '/ws': {
              target: requiredDevEnv('CHATAO_SERVER_URL'),
              ws: true,
              changeOrigin: true,
            },
          },
        }
      : undefined,
}));
