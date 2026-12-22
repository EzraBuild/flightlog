import { appendFileSync } from 'node:fs';
import path from 'node:path';
import type { SessionChange, SessionDetail } from '../src/core/api';
import { expect, LIVE, openSession, step, steps, test } from './fixtures';

const TITLE = 'Cart total is one cent off with a discount';

test('the open timeline grows while the agent writes to its log', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 4_000 });
  await openSession(page, TITLE, LIVE);
  const before = await steps(page).count();
  // Only a session that changed lately is watched closely, so make it recent.
  const key = new URL(page.url()).hash.split('/')[2]!;
  const detail = (await (
    await page.request.get(`${LIVE}api/sessions/${key}`)
  ).json()) as SessionDetail;
  const { file, cwd, sessionId } = detail.session.meta;
  const at = Date.now();
  const record = (n: number, content: string) =>
    JSON.stringify({
      type: 'user',
      uuid: `live-${n}`,
      sessionId,
      cwd,
      timestamp: new Date(at + n * 1_000).toISOString(),
      message: { role: 'user', content },
    }) + '\n';
  const update = page.waitForResponse((r) => r.url().includes('?since=') && r.status() === 200);
  appendFileSync(file, record(1, 'Also round the tax the same way.'));
  // Only the new step is sent, not the whole session again.
  const body = (await (await update).json()) as SessionChange;
  expect(body.change).toMatchObject({ from: before, total: before + 1 });
  expect(body.change.steps).toHaveLength(1);
  await expect(step(page, 'Also round the tax the same way.')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  expect(await steps(page).count()).toBe(before + 1);

  // At the end of the page, it stays at the end.
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  appendFileSync(file, record(2, 'And write a test for it.'));
  await expect(step(page, 'And write a test for it.')).toBeInViewport({ timeout: 15_000 });
});

test('an open subagent that is still running shows its new steps', async ({ page }) => {
  await openSession(page, 'Stop duplicate orders when a webhook is retried', LIVE);
  await page.getByRole('button', { name: 'Show its steps' }).first().click();
  await expect(page.getByRole('button', { name: 'Hide its steps' })).toBeVisible();
  const key = new URL(page.url()).hash.split('/')[2]!;
  const detail = (await (
    await page.request.get(`${LIVE}api/sessions/${key}`)
  ).json()) as SessionDetail;
  const { file, cwd, sessionId } = detail.session.meta;
  const agentId = Object.keys(detail.agents)[0]!;
  const transcript = path.join(file.replace(/\.jsonl$/, ''), 'subagents', `agent-${agentId}.jsonl`);
  const said = 'The retry check also covers refunds.';
  appendFileSync(
    transcript,
    JSON.stringify({
      type: 'assistant',
      uuid: 'live-agent-1',
      sessionId,
      cwd,
      isSidechain: true,
      agentId,
      timestamp: new Date().toISOString(),
      message: {
        id: 'msg_live_agent_1',
        model: 'claude-haiku-5-5',
        content: [{ type: 'text', text: said }],
      },
    }) + '\n',
  );
  await expect(step(page, said)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Hide its steps' })).toBeVisible();
});
