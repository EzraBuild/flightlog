import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** Test page for the scrolling budget. Never part of the published package. */
export default defineConfig({
  root: 'tests/perf/scroll',
  plugins: [react()],
  build: { outDir: '../../../test-results/scroll-page', emptyOutDir: true },
});
