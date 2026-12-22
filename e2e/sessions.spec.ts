import { test as base, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { DEMO, EMPTY, expect, heading, test, tooWide, TROUBLE } from './fixtures';
import { E2E_KEY, keyCookie } from './key';

const rows = (page: Page) => page.getByRole('row').filter({ has: page.getByRole('cell') });

async function openDemo(page: Page) {
  await page.goto('/');
  await expect(rows(page)).toHaveCount(16);
  await expect(page.getByRole('progressbar')).toHaveCount(0);
}

test('lists every session with its totals, newest first', async ({ page }) => {
  await openDemo(page);
  await expect(heading(page)).toHaveText('16 sessions in 5 projects');
  const first = rows(page).first();
  await expect(first).toContainText('Stop duplicate orders when a webhook is retried');
  await expect(first).toContainText('acme-api');
  await expect(first).toContainText('Claude Code');
  await expect(first).toContainText(/\$\d+\.\d\d/);
  await expect(first).toContainText(/\+\d+ −\d+/);
  await expect(page.getByText('Still reading')).toHaveCount(0);
});

test('says when the price of a model is not known', async ({ page }) => {
  await openDemo(page);
  await expect(rows(page).filter({ hasText: 'Bump stripe' })).toContainText('Unknown');
});

test('filters by agent, project and text, and clears the filters', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('button', { name: 'Codex' }).click();
  await expect(heading(page)).toHaveText('3 sessions of 16');

  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.getByRole('button', { name: /^acme-api/ }).click();
  await expect(rows(page)).toHaveCount(5);

  await page.keyboard.press('/');
  await page.keyboard.type('rate LIMITS');
  await expect(rows(page)).toHaveCount(1);

  // Filters survive a reload, but the project path must not end up in the address.
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  expect(new URL(page.url()).href).toBe('http://127.0.0.1:4801/');

  await page.getByRole('searchbox').fill('nothing like this');
  await expect(page.getByText('No session matches.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(rows(page)).toHaveCount(16);
});

test('sorts by any column, with the keyboard too', async ({ page }) => {
  await openDemo(page);
  const header = page.getByRole('columnheader', { name: 'Tokens' });
  await header.getByRole('button').focus();
  await page.keyboard.press('Enter');
  await expect(header).toHaveAttribute('aria-sort', 'descending');
  await expect(rows(page).first()).toContainText('Rotate refresh tokens');
  await page.keyboard.press('Enter');
  await expect(header).toHaveAttribute('aria-sort', 'ascending');
  await expect(rows(page).last()).toContainText('Rotate refresh tokens');
});

test('explains where it looked when there are no sessions', async ({ page }) => {
  await page.goto(EMPTY);
  await expect(heading(page)).toHaveText(/No sessions yet/);
  await expect(page.getByText('~/.claude/projects')).toBeVisible();
  await expect(page.getByText('Not found')).toHaveCount(3);
  await expect(page.getByText('cleanupPeriodDays')).toBeVisible();
});

test('shows what went wrong and still lists the rest', async ({ page }) => {
  await page.goto(TROUBLE);
  await expect(page.getByText('2 damaged lines in the log skipped')).toBeVisible();
  await expect(page.getByText(/Could not read this session/)).toBeVisible();
  await expect(page.getByText('Could not read the Codex logs.')).toBeVisible();
  await expect(page.getByText('Could not save the list.')).toBeVisible();
  await expect(rows(page)).toHaveCount(15);
});

test('shows a loading page until the first answer, and server errors', async ({ page }) => {
  let answer = () => {};
  const ready = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/sessions*', async (route) => {
    await ready;
    await route.fulfill({ status: 200, json: { ...EMPTY_LIST, cacheError: 'disk full' } });
  });
  await page.goto('/');
  await expect(heading(page)).toHaveText(/Looking for sessions/);
  answer();
  await expect(page.getByText('disk full')).toBeVisible();
});
const EMPTY_LIST = {
  revision: 1,
  sessions: [],
  sources: [],
  reading: null,
  cacheDir: '/x',
  home: '/home/dev',
};

test('remembers the theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await openDemo(page);
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(await background()).toBe('rgb(5, 5, 5)');
  await page.getByRole('button', { name: 'Use light theme' }).click();
  expect(await background()).toBe('rgb(255, 255, 255)');
  await page.reload();
  expect(await background()).toBe('rgb(255, 255, 255)');
});

for (const width of [1440, 1024, 390]) {
  test(`fits a ${width}px window`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openDemo(page);
    expect(await tooWide(page)).toBe(0);
    // Projects stay reachable: a list on wide screens, a menu on narrow ones.
    if (width < 1240) {
      await page.getByRole('combobox', { name: 'Project' }).selectOption({ label: 'infra (2)' });
    } else {
      await page.getByRole('button', { name: /^infra/ }).click();
    }
    await expect(rows(page)).toHaveCount(2);
  });
}

base('without the key it says to use the link, which opens it', async ({ page, context }) => {
  await page.goto(DEMO);
  await expect(heading(page)).toHaveText(/^Open Flightreel with its link\./);
  await expect(rows(page)).toHaveCount(0);

  // The link from the terminal: the key goes into a cookie and out of the address.
  await page.goto(`${DEMO}?token=${E2E_KEY}`);
  await expect(rows(page)).toHaveCount(16);
  expect(page.url()).toBe(DEMO);

  // Also when it points at a session.
  await page.getByRole('link', { name: 'Stop duplicate orders when a webhook is retried' }).click();
  await expect(heading(page)).toHaveText('Stop duplicate orders when a webhook is retried');
  const at = new URL(page.url()).hash;
  await context.clearCookies();
  await page.reload();
  await expect(heading(page)).toHaveText(/^Open Flightreel with its link\./);
  await page.goto(`${DEMO}?token=${E2E_KEY}${at}`);
  await expect(heading(page)).toHaveText('Stop duplicate orders when a webhook is retried');
  expect(page.url()).toBe(`${DEMO}${at}`);
});

base('says when the server stopped, and reconnects', async ({ page, context }) => {
  await context.addCookies([keyCookie]);
  const port = 4804;
  const start = async () => {
    const script = path.join(import.meta.dirname, 'server.ts');
    const child = spawn(process.execPath, [script, 'demo', String(port)], { stdio: 'pipe' });
    await new Promise((ready) => child.stdout.once('data', ready));
    return child;
  };
  const stop = (child: ReturnType<typeof spawn>) =>
    new Promise((done) => {
      child.once('exit', done);
      child.kill();
    });
  let server = await start();
  try {
    await page.goto(`http://127.0.0.1:${port}/`);
    await expect(rows(page)).toHaveCount(16);
    await stop(server);
    // The page asks again when the tab comes back into view.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByText('Flightreel is not running.')).toBeVisible();
    await expect(rows(page)).toHaveCount(16);
    server = await start();
    await expect(page.getByText('Flightreel is not running.')).toBeHidden({ timeout: 10_000 });
    await expect(rows(page)).toHaveCount(16);
  } finally {
    await stop(server);
  }
});
