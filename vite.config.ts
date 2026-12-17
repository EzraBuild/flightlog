import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'src/viewer',
  plugins: [react()],
  // pnpm dev: the page with hot reload, data from a flightreel that is already running.
  server: { proxy: { '/api': { target: 'http://127.0.0.1:4747', changeOrigin: true } } },
  build: {
    outDir: '../../dist/viewer',
    emptyOutDir: true,
  },
});
