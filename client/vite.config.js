import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// During local dev the backend runs on PORT (default 3000). Proxy API + auth to it.
const BACKEND = process.env.BACKEND_URL || 'http://localhost:3000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: BACKEND, changeOrigin: true },
      '/auth': { target: BACKEND, changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
  },
});
