import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The Vite dev server is intentionally bound to loopback. For LAN/phone access run
// `pnpm build && pnpm start` and open the built app on the Fastify server instead.
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: false,
      },
      '/ws': {
        target: 'ws://127.0.0.1:3000',
        ws: true,
        changeOrigin: false,
      },
    },
  },
  build: {
    target: 'es2020',
    outDir: 'dist',
    sourcemap: false,
  },
});
