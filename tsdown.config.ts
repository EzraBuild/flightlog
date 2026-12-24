import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    cli: 'src/cli/index.ts',
    worker: 'src/node/worker.ts',
    'export-worker': 'src/node/export-worker.ts',
    'search-worker': 'src/node/search-worker.ts',
    'agent-worker': 'src/node/agent-worker.ts',
    // Copied out by `flightreel hooks install`: must run on its own.
    hook: 'src/hook/snapshot.ts',
  },
  format: 'esm',
  platform: 'node',
  outDir: 'dist',
  clean: false,
  dts: false,
});
