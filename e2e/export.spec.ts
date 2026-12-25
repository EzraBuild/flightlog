import { pathToFileURL } from 'node:url';
import { expect, openSession, step, steps, test } from './fixtures';

const FEATURED = 'Stop duplicate orders when a webhook is retried';

test('exports a session as one file that plays with the network off', async ({
  page,
  browser,
}, info) => {
  await openSession(page, FEATURED);
  await page.getByRole('link', { name: 'Export' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Share it as one file\./);
  const findings = page.getByRole('table');
  await expect(findings.getByRole('row', { name: /Home folder path/ }).first()).toBeVisible();
  await expect(page.getByText(/Open the file and look before you share it\./)).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Save HTML file' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(
    /^stop-duplicate-orders-when-a-webhook-is-retried-\d{4}-\d\d-\d\d\.flightreel\.html$/,
  );
  const file = info.outputPath('export.html');
  await download.saveAs(file);

  // A new browser with no network at all, opening the file from disk.
  const offline = await browser.newContext({
    offline: true,
    viewport: { width: 1280, height: 5_000 },
  });
  const opened = await offline.newPage();
  const requests: string[] = [];
  const problems: string[] = [];
  opened.on('request', (r) => {
    if (!r.url().startsWith('file:')) requests.push(r.url());
  });
  opened.on('pageerror', (e) => problems.push(e.message));
  opened.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text());
  });
  await opened.goto(`${pathToFileURL(file).href}#/play/20`);
  await expect(opened.getByRole('heading', { level: 1 })).toHaveText(FEATURED);
  const position = opened.getByRole('slider', { name: 'Position' });
  await expect(position).toHaveAttribute('aria-valuetext', /^Step 25 of 25/, { timeout: 15_000 });
  await expect(step(opened, 'Yes, refunds had the same problem.')).toBeInViewport();
  // Paths are shown from the home folder, never with the user's own.
  await expect(opened.getByText('~/acme-api', { exact: true })).toBeVisible();
  await expect(opened.getByText(/\d+ secrets and personal details removed/)).toBeVisible();
  // The subagent is in the file.
  await opened.keyboard.press('Escape');
  await opened.evaluate(() => window.scrollTo(0, 0));
  await opened.getByRole('button', { name: 'Show its steps' }).click();
  await expect(steps(opened)).toHaveCount(30);
  expect(requests).toEqual([]);
  expect(problems).toEqual([]);
  await offline.close();
});

test('says how long a slow export has been reading, and what is faster', async ({ page }) => {
  await openSession(page, FEATURED);
  // Hold the answer back, as for a session with hundreds of subagents.
  await page.route(/\/api\/sessions\/[^/]+\/export\?/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 6_500));
    await route.continue();
  });
  await page.getByRole('link', { name: 'Export' }).click();
  const status = page.locator('.export-preview').getByRole('status');
  await expect(status).toHaveText('Reading the whole session and looking for secrets.');
  await expect(status).toContainText(/\d+ s so far\./, { timeout: 5_000 });
  await expect(status).toContainText('Leaving out subagents is much faster.', { timeout: 5_000 });
  await expect(page.getByRole('table')).toBeVisible({ timeout: 15_000 });
  await expect(status).toHaveCount(0);
});

test('warns when nothing is removed, and can leave file contents out', async ({ page }) => {
  await openSession(page, FEATURED);
  await page.getByRole('link', { name: 'Export' }).click();
  await expect(page.getByRole('link', { name: 'Save HTML file' })).toBeVisible();
  await page.getByRole('checkbox', { name: /Remove secrets/ }).uncheck();
  await expect(page.getByRole('alert')).toContainText('secrets included');
  await expect(page.getByText('Nothing. Redaction is off.')).toBeVisible();
  await page.getByRole('checkbox', { name: /Remove secrets/ }).check();
  await page.getByRole('checkbox', { name: /file contents/ }).uncheck();
  const save = page.getByRole('link', { name: 'Save HTML file' });
  await expect(save).toHaveAttribute('href', /files=0/);
  await page.getByRole('link', { name: 'Back to the session' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(FEATURED);
});
