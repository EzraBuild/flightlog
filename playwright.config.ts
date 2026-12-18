import { defineConfig, devices } from '@playwright/test';

/** One server per scenario of e2e/server.ts. Tests pick one by its address. */
const SCENARIOS = { demo: 4801, empty: 4802, trouble: 4803, live: 4805 };

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  // More browsers at once only makes a busy machine miss the time limits.
  workers: 2,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${SCENARIOS.demo}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: Object.entries(SCENARIOS).map(([scenario, port]) => ({
    command: `node e2e/server.ts ${scenario} ${port}`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 60_000,
  })),
});
