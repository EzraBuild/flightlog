import { defineConfig, devices } from '@playwright/test';

const port = 4788;

export default defineConfig({
  testDir: 'tests/perf',
  testMatch: '*.perf.ts',
  outputDir: 'test-results/perf',
  workers: 1,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://127.0.0.1:${port}`,
    // PW_CHANNEL=chrome measures in the installed Chrome instead of the test browser.
    ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
  },
  webServer: {
    command: `pnpm exec vite preview --config vite.scroll.config.ts --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
  },
});
