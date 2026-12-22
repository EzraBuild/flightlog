/**
 * Take the screenshots in docs/screenshots from made-up sessions, in the installed
 * Chrome, and fail on any console message: pnpm build && node e2e/screenshots.ts
 */
import { chromium, type Page } from '@playwright/test';
import { keyCookie } from './key.ts';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const SIZES = { 1440: 900, 1024: 768, 390: 844 };
const out = path.join(import.meta.dirname, '../docs/screenshots');
mkdirSync(out, { recursive: true });

async function serve(scenario: string, port: number) {
  const script = path.join(import.meta.dirname, 'server.ts');
  const child = spawn(process.execPath, [script, scenario, String(port)], { stdio: 'pipe' });
  await new Promise<void>((resolve, reject) => {
    child.stdout.once('data', () => resolve());
    child.once('exit', (code) => reject(new Error(`${scenario} server stopped: ${code}`)));
  });
  return { url: `http://127.0.0.1:${port}`, stop: () => child.kill() };
}

const browser = await chromium.launch({ channel: 'chrome' });
const messages: string[] = [];

async function shoot(
  url: string,
  name: string,
  theme: 'dark' | 'light',
  ready: string,
  prepare: (page: Page) => Promise<void> = async () => {},
) {
  for (const [width, height] of Object.entries(SIZES)) {
    const page: Page = await browser.newPage({
      viewport: { width: Number(width), height },
      colorScheme: theme,
    });
    await page.context().addCookies([keyCookie]);
    page.on('console', (m) => messages.push(`${name} ${width}: ${m.text()}`));
    page.on('pageerror', (e) => messages.push(`${name} ${width}: ${e.message}`));
    await page.goto(url);
    await page.getByText(ready).first().waitFor();
    await prepare(page);
    await page.evaluate(() => document.fonts.ready);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    if (overflow > 0) messages.push(`${name} ${width}: page is ${overflow}px too wide`);
    await page.screenshot({ path: path.join(out, `${name}-${theme}-${width}.png`) });
    await page.close();
  }
}

/** Open the first demo session, at its diffs. */
async function openTimeline(page: Page) {
  await page.getByRole('link', { name: 'Stop duplicate orders' }).click();
  await page.getByRole('article').first().waitFor();
  await page.waitForTimeout(500); // Colours of the code follow a moment later.
}

const demo = await serve('demo', 4791);
const empty = await serve('empty', 4792);
const trouble = await serve('trouble', 4793);
try {
  await shoot(demo.url, 'sessions', 'dark', 'Stop duplicate orders');
  await shoot(demo.url, 'sessions', 'light', 'Stop duplicate orders');
  await shoot(demo.url, 'timeline', 'dark', 'Stop duplicate orders', openTimeline);
  await shoot(demo.url, 'timeline', 'light', 'Stop duplicate orders', openTimeline);
  await shoot(demo.url, 'timeline-diffs', 'dark', 'Stop duplicate orders', async (page) => {
    await openTimeline(page);
    await page.evaluate(() => window.scrollTo(0, 1_150));
    await page.waitForTimeout(500);
  });
  for (const theme of ['dark', 'light'] as const) {
    await shoot(demo.url, 'replay', theme, 'Stop duplicate orders', async (page) => {
      await openTimeline(page);
      for (let i = 0; i < 11; i++) await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(1_200); // The newest file stops glowing.
    });
  }
  await shoot(demo.url, 'export', 'dark', 'Stop duplicate orders', async (page) => {
    await openTimeline(page);
    await page.getByRole('link', { name: 'Export' }).click();
    await page.getByRole('link', { name: 'Save HTML file' }).waitFor();
  });
  await shoot(demo.url, 'search', 'dark', 'Stop duplicate orders', async (page) => {
    await page.getByRole('link', { name: 'Search all sessions' }).click();
    await page.getByRole('button', { name: 'Commands' }).click();
    await page.getByRole('searchbox').fill('pnpm');
    await page.getByText(/steps? in \d+ sessions?\./).waitFor();
  });
  await shoot(empty.url, 'sessions-empty', 'dark', 'No sessions yet.');
  await shoot(trouble.url, 'sessions-trouble', 'dark', 'damaged lines');
} finally {
  await browser.close();
  for (const s of [demo, empty, trouble]) s.stop();
}
if (messages.length) {
  console.error(messages.join('\n'));
  process.exit(1);
}
console.log('Screenshots saved, console clean.');
