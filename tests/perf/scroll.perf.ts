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
    const list = page.getByRole('feed', { name: 'Session steps' });
    await expect(list.locator('article').first()).toBeVisible();
    const run = await list.evaluate(async (el, step): Promise<Run> => {
      const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
      for (let i = 0; i < 30; i++) await frame();
      const times: number[] = [];
      let rows = 0;
      let last = await frame();
      for (let i = 0; i < 300; i++) {
        window.scrollBy(0, step);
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
  const list = page.getByRole('feed', { name: 'Session steps' });
  const last = list.locator('[data-index="9999"]');
  await expect(async () => {
    // Rows are measured as they appear, so the end moves a little at first.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(last).toBeInViewport({ timeout: 500 });
  }).toPass();
  const some = list.locator('[data-index]', { has: page.getByText(/^Show all/) }).last();
  const long = list.locator(`[data-index="${await some.getAttribute('data-index')}"]`);
  const before = (await long.boundingBox())!.height;
  await long.getByRole('button').first().click();
  await expect(long.getByRole('button').first()).toHaveAttribute('aria-expanded', 'true');
  expect((await long.boundingBox())!.height).toBeGreaterThan(before);
});

test('search in 10,000 steps answers quickly', async ({ page }) => {
  await page.goto('/');
  const list = page.getByRole('feed', { name: 'Session steps' });
  await expect(list.locator('article').first()).toBeVisible();
  const start = Date.now();
  await page.getByRole('searchbox').fill('module-7/file-47');
  await expect(page.getByText(/^\d+ steps of 10,000/)).toBeVisible();
  expect(Date.now() - start).toBeLessThan(process.env.CI ? 3_000 : 1_000);
});

test('a replay of 10,000 steps at 20x stays smooth', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('article').first()).toBeVisible();
  await page.getByRole('button', { name: '20x', exact: true }).click();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const run = await page.evaluate(async (): Promise<Run> => {
    const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
    const times: number[] = [];
    let rows = 0;
    let last = await frame();
    for (let i = 0; i < 300; i++) {
      const now = await frame();
      times.push(now - last);
      last = now;
      rows = Math.max(rows, document.querySelectorAll('article').length);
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
  });
  const out = process.env.FLIGHTREEL_REPORT;
  if (out) writeFileSync(`${out}.replay.json`, JSON.stringify({ name: 'replay', ...run }) + '\n');
  // It really played: steps appeared one after another.
  await expect(page.getByRole('slider', { name: 'Position' })).not.toHaveAttribute(
    'aria-valuetext',
    /^Step 1 of/,
  );
  expect(run.p95, `frame times: ${JSON.stringify(run)}`).toBeLessThan(MAX_P95_MS);
});
