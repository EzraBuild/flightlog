import type { Page } from '@playwright/test';
import { expect, openSession, step, steps, test, tooWide } from './fixtures';

const FEATURED = 'Stop duplicate orders when a webhook is retried';

const play = (page: Page) => page.getByRole('button', { name: 'Play', exact: true });
const position = (page: Page) => page.getByRole('slider', { name: 'Position' });
const file = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Files' }).getByRole('button', { name });
/** How many steps of the session are on screen, as the timeline itself says. */
const shown = (page: Page) => steps(page).first();

test('plays a session to the end at 20x and lights up its files', async ({ page }) => {
  await openSession(page, FEATURED);
  await expect(file(page, 'orders.ts')).toContainText('+10 −4');
  await page.getByRole('button', { name: '20x', exact: true }).click();
  await play(page).click();
  // It starts from nothing.
  await expect(shown(page)).not.toHaveAttribute('aria-setsize', '25');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  // The newest step stays in view while it plays, and at the end.
  await expect(play(page)).toBeVisible({ timeout: 15_000 });
  await expect(position(page)).toHaveAttribute('aria-valuetext', /^Step 25 of 25/);
  await expect(step(page, 'Yes, refunds had the same problem.')).toBeInViewport();
  await expect(file(page, 'orders.ts')).toContainText('+10 −4');
  await expect(file(page, 'refunds.ts')).toContainText('+5 −2');
  await expect(page.getByText('5 changed')).toBeVisible();
});

test('steps through with the keyboard, with running counts', async ({ page }) => {
  await openSession(page, FEATURED);
  const key = (name: string, times = 1) =>
    Array.from({ length: times }).reduce<Promise<void>>(
      (p) => p.then(() => page.keyboard.press(name)),
      Promise.resolve(),
    );
  await key('ArrowRight');
  await expect(position(page)).toHaveAttribute('aria-valuetext', /^Step 1 of 25, Prompt/);
  await expect(steps(page)).toHaveCount(1);
  await expect(file(page, 'orders.ts')).not.toContainText('+');
  await expect(page.getByText('None changed')).toBeVisible();

  await key('ArrowRight', 8);
  await expect(position(page)).toHaveAttribute('aria-valuetext', /^Step 9 of 25, Edit/);
  await expect(file(page, 'orders.ts')).toContainText('+6 −2');
  await expect(file(page, 'orders.ts')).toHaveAttribute('data-lit', 'true');
  await expect(file(page, '0042_orders_stripe_event.sql')).not.toHaveAttribute('data-lit');
  await expect(step(page, 'src/db/queries/orders.ts').last()).toBeInViewport();

  await key('ArrowLeft');
  await expect(file(page, 'orders.ts')).not.toContainText('+');

  await key('3');
  await expect(page.getByRole('button', { name: '5x', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await key(' ');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await key(' ');
  await expect(play(page)).toBeVisible();

  await key('Escape');
  await expect(shown(page)).toHaveAttribute('aria-setsize', '25');
});

test('seeks with the bar', async ({ page }) => {
  await openSession(page, FEATURED);
  const box = (await position(page).boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2);
  await expect(position(page)).toHaveAttribute('aria-valuetext', /^Step 1\d of 25/);
  await position(page).focus();
  await page.keyboard.press('Home');
  await expect(position(page)).toHaveAttribute('aria-valuetext', /^Step 1 of 25/);
  await page.keyboard.press('ArrowRight');
  await expect(position(page)).toHaveAttribute('aria-valuetext', /^Step 2 of 25/);
  await page.keyboard.press('End');
  await expect(position(page)).toHaveAttribute('aria-valuetext', /^Step 25 of 25/);
});

test('lets you read while it plays, and catches up again', async ({ page }) => {
  await openSession(page, FEATURED);
  for (let i = 0; i < 15; i++) await page.keyboard.press('ArrowRight');
  await expect(step(page, 'pnpm vitest run').last()).toBeInViewport();
  await page.mouse.move(800, 400);
  await page.mouse.wheel(0, -1_500);
  const catchUp = page.getByRole('button', { name: 'Go to the newest step' });
  await expect(catchUp).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(position(page)).toHaveAttribute('aria-valuetext', /^Step 16 of 25/);
  await expect(catchUp).toBeVisible();
  await catchUp.click();
  await expect(catchUp).toBeHidden();
  await expect(step(page, '431 passed (431)')).toBeInViewport();
});

test('shows only the steps of one file', async ({ page }) => {
  await openSession(page, FEATURED);
  await file(page, 'webhooks.ts').click();
  await expect(page.getByRole('status')).toContainText('2 steps of 25 with webhooks.ts');
  await expect(steps(page)).toHaveCount(2);
  await file(page, 'webhooks.ts').click();
  await expect(page.getByRole('status')).toHaveCount(0);
});

test('works on a phone, with the files folded away', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSession(page, FEATURED);
  await expect(file(page, 'orders.ts')).toBeHidden();
  await page.getByRole('button', { name: 'Files' }).click();
  await expect(file(page, 'orders.ts')).toBeVisible();
  await page.getByRole('button', { name: 'Files' }).click();
  await page.getByRole('button', { name: '20', exact: true }).click();
  await play(page).click();
  await expect(position(page)).toHaveAttribute('aria-valuetext', /^Step 25 of 25/, {
    timeout: 15_000,
  });
  expect(await tooWide(page)).toBe(0);
});
