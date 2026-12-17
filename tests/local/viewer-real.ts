/**
 * Open the built viewer on this machine's real sessions, with an empty cache and
 * then with a full one. Prints numbers only and takes no screenshots.
 * Run with: pnpm build && node tests/local/viewer-real.ts
 */
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionList } from '../../src/core/api.ts';

const PORT = 4811;
const home = mkdtempSync(path.join(os.tmpdir(), 'flightreel-real-'));
const cli = path.join(import.meta.dirname, '../../dist/cli.mjs');
const since = (t: number) => Math.round(performance.now() - t);

async function run(label: string) {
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
  await run('full cache');
} finally {
  rmSync(home, { recursive: true, force: true });
}
