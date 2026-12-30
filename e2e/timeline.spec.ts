import {
  DEMO,
  expect,
  heading,
  openSession,
  step,
  steps,
  test,
  tooWide,
  TROUBLE,
} from './fixtures';

const FEATURED = 'Stop duplicate orders when a webhook is retried';
/** Tall enough for a whole session, so tests do not depend on what is scrolled into view. */
const TALL = { width: 1440, height: 5_000 };

test.describe('a whole session', () => {
  test.use({ viewport: TALL });

  test('shows every kind of step', async ({ page }) => {
    await openSession(page, FEATURED);
    await expect(page).toHaveTitle(`${FEATURED} - Flightreel`);
    await expect(steps(page)).toHaveCount(25);
    await expect(page.getByText('fix/webhook-retries', { exact: true })).toBeVisible();
    await expect(step(page, 'Customers get two orders').first()).toContainText('Prompt');
    await expect(step(page, 'migrations/0042')).toContainText('New file');
    await expect(step(page, 'checkpoint-sync')).toContainText('Unknown');
    await expect(page.getByText('9m 20s later')).toBeVisible();
    // Markdown of the agent.
    await expect(page.getByRole('cell', { name: 'returns the first one' })).toBeVisible();
    // Tokens and cost of a response.
    await expect(step(page, 'Found it. Nothing ties')).toContainText(/26\.6K tok\$0\.0\d/);
  });

  test('shows an edit as a diff with line numbers and colours', async ({ page }) => {
    await openSession(page, FEATURED);
    const edit = step(page, 'src/routes/webhooks.ts').filter({ hasText: '+1 −1' });
    const added = edit.locator('.line[data-kind="add"]');
    await expect(added).toHaveText('Added: await createOrder(event.data.object, event.id);');
    await expect(added.locator('.no').last()).toHaveAttribute('data-no', '10');
    await expect(edit.locator('.line[data-kind="del"]')).toHaveCount(1);
    // Colours arrive a moment after the text.
    await expect(added.locator('.text span[style]').first()).toBeVisible();
  });

  test('cuts long output and opens it on request', async ({ page }) => {
    await openSession(page, FEATURED);
    const run = step(page, 'pnpm vitest run').filter({ hasText: '431 passed' }).first();
    await expect(run).not.toContainText('suite-01.test.ts');
    await run.getByRole('button', { name: 'Show all 43 lines' }).click();
    await expect(run).toContainText('suite-01.test.ts');
    await run.getByRole('button', { expanded: true }).click();
    await expect(run).not.toContainText('suite-01.test.ts');
  });

  test('marks failures, with the end of the output', async ({ page }) => {
    await openSession(page, FEATURED);
    const failed = step(page, 'Failed, exit 1');
    await expect(failed).toHaveCount(1);
    await expect(failed).toContainText('Tests 1 failed | 15 passed (16)');
    await expect(failed).toContainText('pnpm vitest run test/orders.test.ts');
  });

  test('loads the steps of a subagent when it is opened', async ({ page }) => {
    await openSession(page, FEATURED);
    await expect(page.getByText('webhook-log.ts stores every delivery')).toHaveCount(0);
    await page.getByRole('button', { name: 'Show its steps' }).click();
    await expect(steps(page)).toHaveCount(30);
    await expect(step(page, 'Find every webhook handler')).toContainText('Task');
    await page.getByRole('button', { name: 'Hide its steps' }).click();
    await expect(steps(page)).toHaveCount(25);
  });

  test('says so when a subagent cannot be read, and tries again', async ({
    page,
    consoleMessages,
  }) => {
    let broken = true;
    await page.route('**/agents/*', (route) =>
      broken ? route.fulfill({ status: 500, json: { error: 'disk error' } }) : route.continue(),
    );
    await openSession(page, FEATURED);
    await page.getByRole('button', { name: 'Show its steps' }).click();
    await expect(page.getByRole('alert')).toHaveText('Could not read its log. disk error');
    broken = false;
    await page.getByRole('button', { name: 'Hide its steps' }).click();
    await page.getByRole('button', { name: 'Show its steps' }).click();
    await expect(steps(page)).toHaveCount(30);
    consoleMessages.length = 0; // The browser reports the failed request.
  });

  test('filters steps', async ({ page }) => {
    await openSession(page, FEATURED);
    const filter = (name: RegExp) => page.getByRole('button', { name }).click();
    await filter(/^Prompts 2$/);
    await expect(steps(page)).toHaveCount(2);
    await filter(/^Edits 6$/);
    await expect(steps(page)).toHaveCount(6);
    await filter(/^Errors 1$/);
    await expect(steps(page)).toHaveCount(1);
    await expect(page.getByRole('status')).toContainText('1 step of 25');
    await page.getByRole('button', { name: 'Show all steps' }).click();
    await expect(steps(page)).toHaveCount(25);
  });

  test('searches text, output and code, and marks what it found', async ({ page }) => {
    await openSession(page, FEATURED);
    await page.keyboard.press('/');
    await page.keyboard.type('STRIPE_EVENT_ID_KEY');
    await expect(steps(page)).toHaveCount(2);
    await expect(page.locator('mark').first()).toHaveText('stripe_event_id_key');
    await expect(page.getByRole('status')).toContainText('One subagent is closed');
    await page.keyboard.press('Escape');
    await expect(steps(page)).toHaveCount(25);
    await page.getByRole('searchbox').fill('not in here');
    await expect(page.getByText('No step matches.')).toBeVisible();
  });
});

test('works with the keyboard', async ({ page }) => {
  await openSession(page, FEATURED);
  for (let i = 0; i < 4; i++) await page.keyboard.press('j');
  await expect(steps(page).and(page.locator(':focus'))).toContainText('createOrder');
  await page.keyboard.press('Enter');
  await expect(page.locator(':focus')).toContainText('src/routes/webhooks.ts:10');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('k');
  await expect(page.locator(':focus')).toContainText('Two orders for one payment');
  // Far below: the step scrolls into view and gets the focus.
  for (let i = 0; i < 40; i++) await page.keyboard.press('j');
  await expect(page.locator(':focus')).toContainText('Yes, refunds had the same problem.');
  await expect(page.locator(':focus')).toBeInViewport();
});

test('a link to a step opens the session there', async ({ page }) => {
  await openSession(page, FEATURED);
  await page.getByRole('searchbox').fill('commit -m');
  const link = steps(page).getByRole('link').first();
  await link.click();
  const address = page.url();
  expect(address).toMatch(/#\/session\/[0-9a-f]{16}\/\w+$/);
  // Back in the full timeline, at that step.
  await expect(page.getByRole('status')).toHaveCount(0);
  const target = step(page, 'git add -A');
  await expect(target).toBeInViewport();

  await page.goto('about:blank');
  await page.goto(address);
  await expect(step(page, 'git add -A')).toBeInViewport();
  await page.reload();
  await expect(step(page, 'git add -A')).toBeInViewport();
});

test('goes back to the list where it was', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 500 });
  await page.goto(DEMO);
  await page.getByRole('link', { name: 'Replace moment with date-fns' }).click();
  await expect(heading(page)).toHaveText('Replace moment with date-fns');
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.getByRole('link', { name: 'All sessions', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Replace moment with date-fns' })).toBeInViewport();
});

test('opens sessions of every agent', async ({ page }) => {
  for (const title of ['Why does GET /orders take 900 ms?', 'Add a dark mode toggle']) {
    await page.goto(DEMO);
    await page.getByRole('link', { name: title }).click();
    await expect(steps(page).first()).toContainText('Prompt');
  }
});

test('explains a session that is gone', async ({ page, consoleMessages }) => {
  await page.goto(`${DEMO}#/session/0123456789abcdef`);
  await expect(heading(page)).toHaveText(/Could not open this session. Its log was deleted/);
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await page.getByRole('link', { name: 'All sessions', exact: true }).click();
  await expect(heading(page)).toHaveText(/16 sessions/);
  consoleMessages.length = 0; // The browser reports the 404.
});

test('shows what could not be read', async ({ page }) => {
  await openSession(page, 'Session with damaged lines', TROUBLE);
  await expect(page.getByRole('alert')).toContainText(
    '2 damaged lines in the log skipped. Lines 2, 3.',
  );
  await expect(steps(page)).toHaveCount(1);
});

test('shows a call that never ran as declined, with the reason, not as a failure', async ({
  page,
}) => {
  await openSession(page, 'Tidy up the config loader.', TROUBLE);
  const deploy = step(page, 'npm run deploy');
  await expect(deploy.getByText('Blocked by auto mode')).toBeVisible();
  await expect(deploy.getByText('Blocked by auto mode')).toHaveAttribute(
    'title',
    'Auto mode blocked this call, so it did not run.',
  );
  await expect(deploy.getByText('deploying needs approval')).toBeVisible();
  await expect(deploy.getByText('Failed')).toHaveCount(0);
  await expect(page.getByText(/ran no commands, 1 call declined/)).toBeVisible();
  await expect(page.getByText('1 declined call')).toBeVisible();
});

for (const width of [1440, 1024, 390]) {
  test(`fits a ${width}px window`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openSession(page, FEATURED);
    expect(await tooWide(page)).toBe(0);
    await page.getByRole('button', { name: /^Errors/ }).click();
    await expect(steps(page)).toHaveCount(1);
    expect(await tooWide(page)).toBe(0);
  });
}

test('sums the session up, with the cost by model', async ({ page }) => {
  await openSession(page, FEATURED);
  const summary = page.getByRole('region', { name: 'Summary' });
  await expect(summary.locator('.headline')).toHaveText(
    /^Changed 5 files \(\+43 −7\), ran 5 commands \(1 failed\), 3m 23s, ~\$0\.\d\d\. Subagents included \(1\)\.$/,
  );
  await expect(summary).toContainText('Files changed5+43 −7');
  await summary.getByText('How the cost is worked out').click();
  await expect(summary.getByRole('row', { name: /claude-haiku-5-5/ })).toBeVisible();
  await expect(summary.getByRole('link', { name: 'OpenAI' })).toHaveAttribute(
    'href',
    'https://developers.openai.com/api/docs/pricing',
  );
});

test('says so when the price of a model is not known', async ({ page }) => {
  await openSession(page, 'Bump stripe to the latest version and fix what breaks');
  const summary = page.getByRole('region', { name: 'Summary' });
  await expect(summary.locator('.headline')).toHaveText(/, cost unknown$/);
  await expect(summary).toContainText('Est. costUnknown');
});
