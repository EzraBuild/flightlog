import { expect, test as base, type Page } from '@playwright/test';
import { keyCookie } from './key';

/** Addresses of the made-up data sets, see playwright.config.ts and e2e/server.ts. */
export const DEMO = 'http://127.0.0.1:4801/';
export const EMPTY = 'http://127.0.0.1:4802/';
export const TROUBLE = 'http://127.0.0.1:4803/';
/** Its logs may be changed by tests. */
export const LIVE = 'http://127.0.0.1:4805/';

/** Every test fails on console errors and warnings, except where it expects them. */
export const test = base.extend<{ consoleMessages: string[] }>({
  // Every page has the key, as after opening the link from the terminal.
  context: async ({ context }, use) => {
    await context.addCookies([keyCookie]);
    await use(context);
  },
  consoleMessages: [
    async ({ page }, use) => {
      const messages: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'error' || m.type() === 'warning') messages.push(m.text());
      });
      page.on('pageerror', (e) => messages.push(e.message));
      await use(messages);
      expect(messages).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export const heading = (page: Page) => page.getByRole('heading', { level: 1 });
export const steps = (page: Page) => page.getByRole('article');
export const step = (page: Page, text: string | RegExp) => steps(page).filter({ hasText: text });

/** Open a session from the list, the way a person does. */
export async function openSession(page: Page, title: string, from = DEMO) {
  await page.goto(from);
  await page.getByRole('link', { name: title }).click();
  // The first open of a session reads its whole log, which is slow on shared CI machines.
  await expect(heading(page)).toHaveText(title, { timeout: 20_000 });
  await expect(steps(page).first()).toBeVisible();
}

export const tooWide = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
