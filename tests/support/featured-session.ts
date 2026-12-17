/**
 * One made-up Claude Code session written out by hand, with every kind of step the
 * timeline can show: thinking, Markdown, searches, a subagent, diffs, a new file, a
 * failing test, a long output, a record nobody knows, and a pause.
 *
 * Run by Node directly, so it imports nothing from the project.
 */

export interface FeaturedSession {
  main: object[];
  agentId: string;
  agent: object[];
  agentMeta: object;
}

interface Options {
  sessionId: string;
  cwd: string;
  branch: string;
  title: string;
  prompt: string;
}

type Line = string;

/** A hunk from lines that start with ' ', '+' or '-'. */
function hunk(start: number, lines: Line[], shift = 0): object {
  const count = (skip: string) => lines.filter((l) => l[0] !== skip).length;
  return {
    oldStart: start,
    oldLines: count('+'),
    newStart: start + shift,
    newLines: count('-'),
    lines,
  };
}
const side = (lines: Line[], skip: string) =>
  lines
    .filter((l) => l[0] !== skip)
    .map((l) => l.slice(1))
    .join('\n');

const HANDLER_BEFORE = `import { Hono } from 'hono';
import { createOrder } from '../db/queries/orders';
import { verifySignature } from '../lib/stripe';

export const webhooks = new Hono();

webhooks.post('/stripe', async (c) => {
  const event = await verifySignature(c.req.raw);
  if (event.type === 'checkout.session.completed') {
    await createOrder(event.data.object);
  }
  return c.json({ received: true });
});
`;

const MIGRATION = `-- One order per Stripe event. Retries of the same event must not add a second one.
alter table orders add column stripe_event_id text;

create unique index concurrently orders_stripe_event_id_key
  on orders (stripe_event_id)
  where stripe_event_id is not null;
`;

const TEST_FILE = `import { describe, expect, it } from 'vitest';
import { app } from '../src/app';
import { countOrders, signedEvent } from './helpers';

describe('POST /webhooks/stripe', () => {
  it('creates one order when Stripe sends the same event twice', async () => {
    const event = signedEvent('checkout.session.completed');
    await app.request('/webhooks/stripe', event);
    await app.request('/webhooks/stripe', event);
    expect(await countOrders()).toBe(1);
  });

  it('creates one order when both deliveries arrive together', async () => {
    const event = signedEvent('checkout.session.completed');
    await Promise.all([
      app.request('/webhooks/stripe', event),
      app.request('/webhooks/stripe', event),
    ]);
    expect(await countOrders()).toBe(1);
  });
});
`;

const FAILED_RUN = `Exit code 1

 RUN  v5.1.2 ~/acme-api

 ✓ test/orders.test.ts (14 tests) 212ms
 ❯ test/webhooks.test.ts (2 tests | 1 failed) 388ms
   ✓ creates one order when Stripe sends the same event twice 141ms
   × creates one order when both deliveries arrive together 203ms

 FAIL  test/webhooks.test.ts > creates one order when both deliveries arrive together
PostgresError: duplicate key value violates unique constraint "orders_stripe_event_id_key"
 ❯ createOrder src/db/queries/orders.ts:31:14

 Test Files  1 failed | 1 passed (2)
      Tests  1 failed | 15 passed (16)`;

const suite = (files: number, last: string) =>
  [
    '',
    ' RUN  v5.1.2 ~/acme-api',
    '',
    ...Array.from(
      { length: files },
      (_, i) =>
        ` ✓ test/suite-${String(i + 1).padStart(2, '0')}.test.ts (${4 + ((i * 7) % 19)} tests)`,
    ),
    '',
    last,
  ].join('\n');

export function featuredSession(o: Options): FeaturedSession {
  const main: object[] = [];
  const agent: object[] = [];
  const agentId = 'a7c41e09b2d83f516';
  let out = main;
  let n = 0;
  let clock = 0;
  let context = 21_400;

  const base = (seconds: number) => ({
    uuid: `feature0-0000-4000-8000-${(++n).toString(16).padStart(12, '0')}`,
    sessionId: o.sessionId,
    cwd: o.cwd,
    version: '2.1.346',
    gitBranch: o.branch,
    timestamp: (clock += Math.round(seconds * 1_000)),
    ...(out === agent ? { isSidechain: true, agentId } : {}),
  });
  const user = (content: unknown, seconds: number, extra: object = {}) =>
    out.push({ ...base(seconds), type: 'user', message: { role: 'user', content }, ...extra });
  const say = (blocks: object[], seconds: number, written: number) => {
    const id = `msg_feature_${n}`;
    const model = out === agent ? 'claude-haiku-5-5' : 'claude-opus-5-5';
    const added = 500 + written * 2;
    const usage = {
      input_tokens: 3,
      output_tokens: written,
      cache_read_input_tokens: context,
      cache_creation_input_tokens: added,
      cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: added },
    };
    for (const block of blocks) {
      const message = { id, model, content: [block], usage };
      out.push({ ...base(seconds / blocks.length), type: 'assistant', message });
    }
    context += added;
  };
  const think = (thinking: string) => ({ type: 'thinking', thinking, signature: '' });
  const text = (t: string) => ({ type: 'text', text: t });
  const call = (
    name: string,
    input: object,
    result: string,
    seconds: number,
    extra: { before?: object[]; details?: object; failed?: boolean } = {},
  ) => {
    const id = `toolu_feature_${n}`;
    say([...(extra.before ?? []), { type: 'tool_use', id, name, input }], 5, 160);
    const block = {
      type: 'tool_result',
      tool_use_id: id,
      content: result,
      is_error: extra.failed === true,
    };
    user([block], seconds, { toolUseResult: extra.details ?? {} });
  };
  const at = (file: string) => `${o.cwd}/${file}`;
  const edit = (file: string, start: number, lines: Line[], before: object[] = []) =>
    call(
      'Edit',
      { file_path: at(file), old_string: side(lines, '+'), new_string: side(lines, '-') },
      `The file ${at(file)} has been updated.`,
      0.4,
      { before, details: { filePath: at(file), structuredPatch: [hunk(start, lines)] } },
    );
  const write = (file: string, content: string) =>
    call('Write', { file_path: at(file), content }, `File created at: ${at(file)}`, 0.3, {
      details: { type: 'create', filePath: at(file), content, structuredPatch: [] },
    });
  const numbered = (code: string, from = 1) =>
    code
      .trimEnd()
      .split('\n')
      .map((l, i) => `${String(i + from).padStart(6)}\t${l}`)
      .join('\n');

  // Find the cause.
  user(o.prompt, 0);
  say(
    [
      think(
        'Two orders for one payment. Stripe retries when we answer slowly or with an error, so the handler probably is not idempotent. Look at the webhook route and at how orders are written.',
      ),
      text("I'll start with the webhook handler and how orders are written."),
    ],
    7,
    190,
  );
  call(
    'Grep',
    { pattern: 'createOrder\\(', path: at('src') },
    'src/routes/webhooks.ts:10\nsrc/routes/orders.ts:42\nsrc/db/queries/orders.ts:18',
    0.6,
  );
  call('Read', { file_path: at('src/routes/webhooks.ts') }, numbered(HANDLER_BEFORE), 0.2);

  // A subagent looks at something else. Its own log is a separate file.
  const launch = `toolu_feature_${n}`;
  const task = {
    description: 'Check other webhook handlers for retries',
    prompt:
      'Find every webhook handler in this repository and tell me which ones handle the same event arriving twice. Read only.',
    subagent_type: 'Explore',
  };
  say([{ type: 'tool_use', id: launch, name: 'Agent', input: task }], 4, 210);
  const resume = { clock, context };
  out = agent;
  context = 9_000;
  user(task.prompt, 1);
  call(
    'Glob',
    { pattern: 'src/**/webhook*.ts' },
    'src/routes/webhooks.ts\nsrc/lib/webhook-log.ts',
    0.5,
  );
  call(
    'Read',
    { file_path: at('src/lib/webhook-log.ts') },
    numbered('export const log = [];'),
    0.2,
  );
  call(
    'Bash',
    { command: "git log --oneline -5 -- 'src/**/webhook*'" },
    '4f2a9c1 Add webhook log\n91be03d Add Stripe webhook',
    0.4,
  );
  const answer =
    'Only the Stripe handler creates data. `webhook-log.ts` stores every delivery, duplicates included, and nothing reads it before an order is created.';
  say([text(answer)], 5, 120);
  out = main;
  const spent = clock - resume.clock;
  context = resume.context;
  user(
    [{ type: 'tool_result', tool_use_id: launch, content: [{ type: 'text', text: answer }] }],
    1,
    {
      toolUseResult: {
        status: 'completed',
        agentId,
        content: [{ type: 'text', text: answer }],
        totalDurationMs: spent,
      },
    },
  );

  say(
    [
      text(
        [
          'Found it. Nothing ties an order to the Stripe event that created it:',
          '',
          '1. Stripe sends `checkout.session.completed`.',
          '2. Our handler takes longer than **10 seconds** when the database is busy, so Stripe gives up and sends it again.',
          '3. `createOrder` inserts a second row, because it only looks at the payload.',
          '',
          '| Delivery | Before | After |',
          '|---|---|---|',
          '| First | creates the order | creates the order |',
          '| Retry | creates **another** order | returns the first one |',
          '',
          "I'll store the event id on the order with a unique index, so the database itself refuses a duplicate.",
        ].join('\n'),
      ),
    ],
    11,
    420,
  );

  // Fix it.
  write('migrations/0042_orders_stripe_event.sql', MIGRATION);
  edit('src/db/queries/orders.ts', 16, [
    ' import { db } from "../client";',
    ' ',
    '-export async function createOrder(session: CheckoutSession) {',
    '+export async function createOrder(session: CheckoutSession, eventId: string) {',
    '   const [order] = await db',
    '     .insert(orders)',
    '-    .values({ sessionId: session.id, total: session.amount_total })',
    '+    .values({',
    '+      sessionId: session.id,',
    '+      total: session.amount_total,',
    '+      stripeEventId: eventId,',
    '+    })',
    '     .returning();',
    '   return order;',
    ' }',
  ]);
  edit('src/routes/webhooks.ts', 7, [
    " webhooks.post('/stripe', async (c) => {",
    '   const event = await verifySignature(c.req.raw);',
    "   if (event.type === 'checkout.session.completed') {",
    '-    await createOrder(event.data.object);',
    '+    await createOrder(event.data.object, event.id);',
    '   }',
    '   return c.json({ received: true });',
    ' });',
  ]);
  write('test/webhooks.test.ts', TEST_FILE);
  call(
    'Bash',
    {
      command:
        'pnpm db:migrate --env test &&\n  pnpm vitest run test/orders.test.ts test/webhooks.test.ts',
      description: 'Migrate the test database and run the tests',
    },
    FAILED_RUN,
    14.2,
    { failed: true },
  );
  edit(
    'src/db/queries/orders.ts',
    22,
    [
      '       total: session.amount_total,',
      '       stripeEventId: eventId,',
      '     })',
      '-    .returning();',
      '-  return order;',
      '+    .onConflictDoNothing({ target: orders.stripeEventId })',
      '+    .returning();',
      '+  // Another delivery of the same event won: return the order it created.',
      '+  return order ?? (await findByStripeEvent(eventId));',
      ' }',
    ],
    [
      think(
        'The index works, but the loser of the race throws. That would make Stripe retry again. Insert and ignore the conflict, then read the order that won.',
      ),
      text(
        'The index does its job, but the second delivery now fails with an error, and Stripe would retry that too. It should return the existing order.',
      ),
    ],
  );
  call(
    'Bash',
    { command: 'pnpm vitest run', description: 'Run all tests' },
    suite(38, ' Test Files  38 passed (38)\n      Tests  431 passed (431)'),
    31.8,
  );
  say(
    [
      text(
        'All **431 tests** pass. A retry now returns the order that the first delivery created, also when both arrive at the same moment.',
      ),
    ],
    6,
    110,
  );

  // A record from a newer version, then a pause and a second prompt.
  out.push({ ...base(1), type: 'checkpoint-sync', state: { files: 4, head: '4f2a9c1' } });
  user('Nice. Do refunds have the same problem? Fix it the same way and commit.', 560);
  call(
    'Read',
    { file_path: at('src/db/queries/refunds.ts') },
    numbered('export async function createRefund() {}'),
    0.2,
    {
      before: [text('Looking at refunds.')],
    },
  );
  edit('src/db/queries/refunds.ts', 9, [
    '-export async function createRefund(charge: Charge) {',
    '-  await db.insert(refunds).values({ chargeId: charge.id });',
    '+export async function createRefund(charge: Charge, eventId: string) {',
    '+  await db',
    '+    .insert(refunds)',
    '+    .values({ chargeId: charge.id, stripeEventId: eventId })',
    '+    .onConflictDoNothing({ target: refunds.stripeEventId });',
    ' }',
  ]);
  call(
    'Bash',
    { command: 'pnpm vitest run', description: 'Run all tests' },
    suite(38, ' Test Files  38 passed (38)\n      Tests  433 passed (433)'),
    30.1,
  );
  call(
    'Bash',
    {
      command: 'git add -A && git commit -m "Create one order and one refund per Stripe event"',
      description: 'Commit',
    },
    '[fix/webhook-retries 8d21f70] Create one order and one refund per Stripe event\n 5 files changed, 61 insertions(+), 7 deletions(-)',
    0.8,
  );
  say(
    [
      text(
        'Yes, refunds had the same problem. Fixed the same way and committed as `8d21f70`. Run the migration before you deploy: the new code writes to a column that does not exist yet.',
      ),
    ],
    6,
    130,
  );
  main.push({ type: 'ai-title', sessionId: o.sessionId, aiTitle: o.title });

  return {
    main,
    agentId,
    agent,
    agentMeta: {
      agentType: 'Explore',
      description: task.description,
      toolUseId: launch,
      spawnDepth: 1,
    },
  };
}
