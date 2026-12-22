import { expect, heading, step, test } from './fixtures';

test('finds when a file was changed and opens the session at that step', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Search all sessions' }).click();
  await expect(heading(page)).toHaveText(/^Search every session\./);
  await page.getByRole('button', { name: 'Files changed' }).click();
  await page.getByRole('searchbox').fill('webhooks.ts');
  await expect(page.getByRole('status')).toHaveText(/^4 steps in 4 sessions\./);
  const result = page.getByRole('listitem').filter({
    has: page.getByRole('heading', { name: 'Stop duplicate orders when a webhook is retried' }),
  });
  await expect(result.getByRole('link', { name: /src\/routes\/webhooks\.ts/ })).toHaveCount(1);
  await result.getByRole('link', { name: /src\/routes\/webhooks\.ts/ }).click();
  await expect(heading(page)).toHaveText('Stop duplicate orders when a webhook is retried');
  const edit = step(page, '+1 −1').filter({ hasText: 'src/routes/webhooks.ts' });
  await expect(edit).toBeInViewport();
  await expect(edit).toHaveAttribute('data-current', 'true');
  // Back to the results, as they were.
  await page.goBack();
  await expect(page.getByRole('status')).toHaveText(/^4 steps in 4 sessions\./);
});

test('finds a command and marks it in the results', async ({ page }) => {
  await page.goto('/#/search');
  await page.getByRole('button', { name: 'Commands' }).click();
  await page.getByRole('searchbox').fill('db:migrate');
  await expect(page.getByRole('status')).toHaveText(/^1 step in 1 session\./);
  const hit = page.getByRole('link', { name: /pnpm db:migrate --env test/ });
  await expect(hit.locator('mark')).toHaveText('db:migrate');
  await expect(hit).toContainText('Run');
  await hit.click();
  await expect(step(page, 'Failed, exit 1')).toBeInViewport();
});

test('says when nothing is found', async ({ page }) => {
  await page.goto('/#/search');
  await page.getByRole('searchbox').fill('no-such-thing-anywhere');
  await expect(page.getByRole('status')).toHaveText(/^Nothing found\./);
});

test('finds a command inside a subagent and opens the subagent at it', async ({ page }) => {
  // The list reads every session first; that also builds the search index.
  await page.goto('/');
  await expect(page.getByRole('row')).not.toHaveCount(0);
  await expect(page.getByRole('progressbar')).toHaveCount(0, { timeout: 20_000 });
  await page.getByRole('link', { name: 'Search all sessions' }).click();
  await page.getByRole('button', { name: 'Commands' }).click();
  await page.getByRole('searchbox').fill('git log --oneline');
  await expect(page.getByRole('status')).toHaveText(/^1 step in 1 session\./);
  await page.getByRole('link', { name: /git log --oneline -5/ }).click();
  await expect(heading(page)).toHaveText('Stop duplicate orders when a webhook is retried');
  await expect(page.getByRole('button', { name: 'Hide its steps' })).toBeVisible();
  const target = step(page, "git log --oneline -5 -- 'src/**/webhook*'");
  await expect(target).toBeInViewport();
  await expect(target).toHaveAttribute('data-current', 'true');
});
