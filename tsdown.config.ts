import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: { cli: 'src/cli/index.ts' },
  format: 'esm',
  platform: 'node',
  outDir: 'dist',
  clean: false,
  dts: false,
});
