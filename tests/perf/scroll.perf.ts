/// <reference lib="dom" />
import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

/**
 * Budget: 10,000 steps scroll at 60 fps. Scrolls the real list and records the
 * time between frames. Shared CI machines are noisy, so the limit there is looser.
 */
const MAX_P95_MS = process.env.CI ? 34 : 20;

interface Run {
  frames: number;
  fps: number;
  p95: number;
  worst: number;
  rows: number;
}

for (const [name, pxPerFrame] of [
  ['reading', 40],
  ['fast', 400],
  ['dragging the scrollbar', 6_000],
] as const) {
  test(`10,000 steps scroll smoothly: ${name}`, async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle('10000 steps');
    const list = page.getByRole('region', { name: 'Session steps' });
    await expect(list.locator('article').first()).toBeVisible();
    const run = await list.evaluate(async (el, step): Promise<Run> => {
      const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
      for (let i = 0; i < 30; i++) await frame();
      const times: number[] = [];
      let rows = 0;
      let last = await frame();
      for (let i = 0; i < 300; i++) {
        el.scrollTop += step;
        const now = await frame();
        times.push(now - last);
        last = now;
        rows = Math.max(rows, el.querySelectorAll('article').length);
      }
      const sorted = [...times].sort((a, b) => a - b);
      const total = times.reduce((a, b) => a + b, 0);
      const round = (n: number) => Math.round(n * 10) / 10;
      return {
        frames: times.length,
        fps: round((times.length * 1000) / total),
        p95: round(sorted[Math.floor(sorted.length * 0.95)]!),
        worst: round(sorted.at(-1)!),
        rows,
      };
    }, pxPerFrame);
    const out = process.env.FLIGHTREEL_REPORT;
    if (out) writeFileSync(`${out}.${pxPerFrame}.json`, JSON.stringify({ name, ...run }) + '\n');
    expect(run.rows, 'rows in the page').toBeLessThan(80);
    expect(run.p95, `frame times: ${JSON.stringify(run)}`).toBeLessThan(MAX_P95_MS);
  });
}

test('the last step is reachable and expanding a step keeps the list working', async ({ page }) => {
  await page.goto('/');
  const list = page.getByRole('region', { name: 'Session steps' });
  await list.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(list.locator('[data-index="9999"]')).toBeVisible();
  const long = list.locator('article', { has: page.locator('pre') }).last();
  const before = (await long.boundingBox())!.height;
  await long.getByRole('button').click();
  await expect(long.getByRole('button')).toHaveAttribute('aria-expanded', 'true');
  expect((await long.boundingBox())!.height).toBeGreaterThanOrEqual(before);
});
