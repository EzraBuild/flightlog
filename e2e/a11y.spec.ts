import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { EMPTY, expect, openSession, test } from './fixtures';

/** WCAG 2.2 A and AA rules, in both themes. */
async function check(page: Page, name: string) {
  for (const scheme of ['dark', 'light'] as const) {
    // No fades: a step that is still fading in reads as low contrast.
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const found = violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
    );
    expect(found, `${name}, ${scheme}`).toEqual([]);
  }
}

test('the list has no accessibility problems', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('row')).not.toHaveCount(0);
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  await check(page, 'list');
  await page.goto(EMPTY);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/No sessions yet/);
  await check(page, 'empty list');
});

test('a session, its replay and its export have no accessibility problems', async ({ page }) => {
  await openSession(page, 'Stop duplicate orders when a webhook is retried');
  await check(page, 'session');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await check(page, 'replay');
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Export' }).click();
  await expect(page.getByRole('link', { name: 'Save HTML file' })).toBeVisible();
  await check(page, 'export');
});

test('a session on a phone has no accessibility problems', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSession(page, 'Stop duplicate orders when a webhook is retried');
  await check(page, 'session on a phone');
});

test('search has no accessibility problems', async ({ page }) => {
  await page.goto('/#/search');
  await page.getByRole('searchbox').fill('pnpm');
  await expect(page.getByRole('status')).toHaveText(/steps? in \d+ sessions?\./);
  await check(page, 'search');
});
