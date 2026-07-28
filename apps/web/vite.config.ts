import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      // Explicit, not 'auto': the server's CSP sets `script-src 'self'`, so
      // the registration must stay an external /registerSW.js and never be
      // inlined into index.html.
      injectRegister: 'script-defer',
      manifest: {
        name: 'Dogear',
        short_name: 'Dogear',
        description: 'Self-hosted read-it-later with first-class X thread support',
        theme_color: '#1c1917',
        background_color: '#faf9f5',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/app-icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/app-icon-512.png', sizes: '512x512', type: 'image/png' },
          // The paw spans ~64% of the canvas, centred — inside the maskable
          // safe zone (the middle 80%), so the same art serves both.
          { src: '/app-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        share_target: {
          action: '/share-target',
          method: 'POST',
          enctype: 'application/x-www-form-urlencoded',
          params: { url: 'url', text: 'text', title: 'title' },
        },
      } as Record<string, unknown>,
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
      },
    }),
  ],
  server: {
    // Deliberately not `PORT`: the root `dev` script runs the server and this
    // app in parallel, and the server already uses `PORT`.
    port: Number(process.env.WEB_PORT ?? 5173),
    proxy: {
      // Overridable so a dev front end can be pointed at a throwaway API
      // instance instead of whatever happens to hold port 3000.
      '/api': process.env.DOGEAR_API_URL ?? 'http://localhost:3000',
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
