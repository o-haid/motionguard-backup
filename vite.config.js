import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:3001', '/camera-socket': { target: 'ws://127.0.0.1:3001', ws: true } },
  },
  build: { outDir: '../dist', emptyOutDir: true },
});
