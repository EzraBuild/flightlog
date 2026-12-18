import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/** The viewer as one HTML file, with its code, styles and fonts inside. Exports fill in the data. */
export default defineConfig({
  root: 'src/viewer/export',
  plugins: [react(), viteSingleFile({ removeViteModuleLoader: true })],
  build: {
    outDir: '../../../dist/export',
    emptyOutDir: true,
    // Fonts go into the page as well.
    assetsInlineLimit: () => true,
  },
});
