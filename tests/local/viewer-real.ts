/**
 * Open the built viewer on this machine's real sessions, with an empty cache and
 * then with a full one. Prints numbers only and takes no screenshots.
 * Run with: pnpm build && node tests/local/viewer-real.ts
 */
import { chromium, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionList } from '../../src/core/api.ts';

const PORT = 4811;
const home = mkdtempSync(path.join(os.tmpdir(), 'flightreel-real-'));
const cli = path.join(import.meta.dirname, '../../dist/cli.mjs');
const since = (t: number) => Math.round(performance.now() - t);

/** Open every session, go to its end, and count what does not look right. */
async function openAll(page: Page, list: SessionList) {
  const times: number[] = [];
  let failed = 0;
  let tooWide = 0;
  let steps = 0;
  let unknown = 0;
  for (const { key } of list.sessions) {
    const start = performance.now();
    await page.evaluate((k) => (window.location.hash = `#/session/${k}`), key);
    const first = page.locator('article').first();
    const ok = await first.waitFor({ timeout: 30_000 }).then(
      () => true,
      () => false,
    );
    times.push(since(start));
    if (!ok) failed++;
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(150);
    }
    const seen = await page.evaluate(() => ({
      wide: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      steps: Number(document.querySelector('article')?.getAttribute('aria-setsize') ?? 0),
      unknown: document.querySelectorAll('article[data-kind="unknown"]').length,
    }));
    if (seen.wide) tooWide++;
    steps += seen.steps;
    unknown += seen.unknown;
    await page.evaluate(() => (window.location.hash = '#/'));
    await page.locator('tbody tr').first().waitFor();
  }
  times.sort((a, b) => a - b);
  console.log('opened', {
    sessions: times.length,
    failed,
    tooWide,
    steps,
    unknown,
    medianMs: times[times.length >> 1],
    slowestMs: times.slice(-5),
  });
}

async function run(label: string, openSessions = false) {
  const started = performance.now();
  const server = spawn(process.execPath, [cli, '--port', String(PORT), '--no-open'], {
    env: { ...process.env, FLIGHTREEL_HOME: home },
    stdio: 'pipe',
  });
  await new Promise((ready) => server.stdout.once('data', ready));
  const serverMs = since(started);
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    let messages = 0;
    page.on('console', () => messages++);
    page.on('pageerror', () => messages++);
    const opened = performance.now();
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.locator('tbody tr').first().waitFor();
    const firstListMs = since(opened);
    let list: SessionList;
    do {
      await new Promise((r) => setTimeout(r, 1_000));
      list = await page.evaluate(async () => (await fetch('/api/sessions')).json());
    } while (list.reading);
    const allReadMs = since(opened);
    await page.waitForFunction(() => document.querySelectorAll('.pending').length === 0);
    const clipped = await page.evaluate(
      () =>
        [...document.querySelectorAll('td.num')].filter((e) => e.scrollWidth > e.clientWidth + 1)
          .length,
    );
    if (openSessions) await openAll(page, list);
    const sessions = list.sessions.length;
    const errors = list.sessions.filter((s) => s.state === 'error').length;
    console.log(label, {
      serverMs,
      firstListMs,
      allReadMs,
      sessions,
      errors,
      clipped,
      consoleMessages: messages,
    });
  } finally {
    await browser.close();
    await new Promise((done) => {
      server.once('exit', done);
      server.kill();
    });
  }
}

try {
  await run('empty cache');
  await run('full cache', true);
} finally {
  rmSync(home, { recursive: true, force: true });
}
