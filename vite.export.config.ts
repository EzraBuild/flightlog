import react from '@vitejs/plugin-react';
import { mkdirSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const PACKAGE =
  /^(.*node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?((?:@[^\\/]+[\\/])?[^\\/]+))/;

/** Note which packages end up in the page, so their licences go with it (scripts/notices.mjs). */
function packagesUsed(out: string): Plugin {
  return {
    name: 'flightreel-packages-used',
    apply: 'build',
    buildEnd() {
      // Package name and folder, from the path of each file in the page.
      const found = new Map<string, string>();
      for (const id of this.getModuleIds()) {
        const m = PACKAGE.exec(id.replace(/^\0/, ''));
        if (m) found.set(m[2]!.replace('\\', '/'), m[1]!);
      }
      mkdirSync(out, { recursive: true });
      const list = [...found].sort().map(([name, dir]) => ({ name, dir }));
      writeFileSync(`${out}/packages.json`, JSON.stringify(list, null, 1));
    },
  };
}

/** The viewer as one HTML file, with its code, styles and fonts inside. Exports fill in the data. */
export default defineConfig({
  root: 'src/viewer/export',
  plugins: [react(), viteSingleFile({ removeViteModuleLoader: true }), packagesUsed('dist')],
  build: {
    outDir: '../../../dist/export',
    emptyOutDir: true,
    // Fonts go into the page as well.
    assetsInlineLimit: () => true,
  },
});
