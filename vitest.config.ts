import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    // Timing tests need the machine to themselves: pnpm perf.
    exclude: ['tests/perf/**', '**/node_modules/**'],
    testTimeout: 20_000,
  },
});
