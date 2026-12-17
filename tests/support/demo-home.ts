/**
 * A home folder with believable, made-up agent logs: for browser tests, screenshots
 * and trying the viewer without showing real sessions. Always writes the same files.
 *
 * Run by Node directly (see e2e/server.ts), so it imports nothing from src.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { featuredSession } from './featured-session.ts';

export const DEMO_USER_HOME = '/home/dev';

/** Small seeded random generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const FILES: Record<string, string[]> = {
  'acme-api': [
    'src/routes/orders.ts',
    'src/routes/webhooks.ts',
    'src/auth/session.ts',
    'src/auth/tokens.ts',
    'src/db/queries/orders.ts',
    'src/lib/rate-limit.ts',
    'src/lib/retry.ts',
    'test/orders.test.ts',
    'test/webhooks.test.ts',
    'test/session.test.ts',
  ],
  storefront: [
    'app/cart/page.tsx',
    'app/cart/totals.ts',
    'app/checkout/page.tsx',
    'components/ProductCard.tsx',
    'components/PriceTag.tsx',
    'lib/format-price.ts',
    'lib/analytics.ts',
    'tests/cart.spec.ts',
    'tests/checkout.spec.ts',
  ],
  'billing-worker': [
    'worker/invoice.py',
    'worker/proration.py',
    'worker/stripe_events.py',
    'worker/settings.py',
    'tests/test_invoice.py',
    'tests/test_proration.py',
  ],
  infra: [
    'terraform/main.tf',
    'terraform/network.tf',
    'terraform/variables.tf',
    '.github/workflows/deploy.yml',
    'docker/api.Dockerfile',
  ],
  'docs-site': ['content/quickstart.md', 'content/webhooks.md', 'content/errors.md', 'nav.json'],
};

interface Spec {
  project: string;
  /** Written out by hand instead of generated. */
  featured?: boolean;
  agent?: 'claude' | 'codex' | 'gemini';
  model?: string;
  /** When it ended, as minutes before DEMO_NOW. */
  ago: number;
  turns: number;
  branch?: string;
  title?: string;
  prompt: string;
}

const MIN = 60_000;
const HOUR = 60;
const DAY = 24 * HOUR;
export const DEMO_NOW = Date.parse('2026-12-17T15:20:00Z');

const SPECS: Spec[] = [
  {
    project: 'acme-api',
    featured: true,
    ago: 12,
    turns: 5,
    branch: 'fix/webhook-retries',
    title: 'Stop duplicate orders when a webhook is retried',
    prompt: 'Customers get two orders when Stripe retries the webhook. Find out why and fix it.',
  },
  {
    project: 'storefront',
    ago: 95,
    turns: 3,
    branch: 'cart-rounding',
    title: 'Cart total is one cent off with a discount',
    prompt: 'The cart total is sometimes one cent off when a 15% discount is applied',
  },
  {
    project: 'storefront',
    agent: 'codex',
    model: 'gpt-5.3-codex',
    ago: 4 * HOUR,
    turns: 4,
    branch: 'cart-rounding',
    prompt: 'Write browser tests for the checkout page, including the declined card path',
  },
  {
    project: 'billing-worker',
    ago: 6 * HOUR,
    turns: 7,
    branch: 'proration',
    title: 'Prorate upgrades by the second, not by the day',
    prompt:
      'Upgrades in the middle of a month are billed by day. Make proration exact to the second.',
  },
  {
    project: 'infra',
    model: 'claude-sonnet-5-5',
    ago: DAY + 2 * HOUR,
    turns: 2,
    title: 'Cache Docker layers in the deploy workflow',
    prompt: 'The deploy workflow rebuilds every Docker layer. Make it use the cache.',
  },
  {
    project: 'acme-api',
    ago: DAY + 5 * HOUR,
    turns: 9,
    branch: 'session-rotation',
    title: 'Rotate refresh tokens and end sessions on password change',
    prompt: 'Rotate the refresh token on every use, and end all sessions when a password changes.',
  },
  {
    project: 'docs-site',
    model: 'claude-haiku-5-5',
    ago: DAY + 7 * HOUR,
    turns: 1,
    title: 'Fix broken links in the webhook guide',
    prompt: 'Fix the broken links in the webhooks page',
  },
  {
    project: 'acme-api',
    agent: 'codex',
    model: 'gpt-5.3-codex',
    ago: 2 * DAY + HOUR,
    turns: 3,
    branch: 'main',
    prompt: 'Why does GET /orders take 900 ms? Profile it and suggest an index.',
  },
  {
    project: 'storefront',
    model: 'claude-fable-5-2',
    ago: 2 * DAY + 6 * HOUR,
    turns: 8,
    branch: 'app-router',
    title: 'Move the product pages to the app router',
    prompt: 'Move the product pages from the pages router to the app router, one route at a time.',
  },
  {
    project: 'billing-worker',
    ago: 3 * DAY,
    turns: 2,
    branch: 'main',
    title: 'Explain the invoice retry schedule',
    prompt: 'How does the invoice retry schedule work? Read the code, do not change anything.',
  },
  {
    project: 'acme-api',
    ago: 4 * DAY + 3 * HOUR,
    turns: 6,
    branch: 'rate-limits',
    title: 'Add rate limits per API key',
    prompt: 'Add a rate limit per API key with a sliding window. Return Retry-After.',
  },
  {
    project: 'storefront',
    agent: 'gemini',
    model: 'gemini-3.8-flash',
    ago: 5 * DAY,
    turns: 2,
    prompt: 'Add a dark mode toggle to the header',
  },
  {
    project: 'infra',
    ago: 5 * DAY + 8 * HOUR,
    turns: 4,
    branch: 'private-subnets',
    title: 'Put the database in a private subnet',
    prompt: 'Move the database to a private subnet without downtime. Write the plan first.',
  },
  {
    project: 'docs-site',
    ago: 7 * DAY,
    turns: 3,
    title: 'Document every error code the API returns',
    prompt: 'List every error code the API can return and write a page that explains each one',
  },
  {
    project: 'billing-worker',
    agent: 'codex',
    model: 'codex-internal-preview',
    ago: 9 * DAY,
    turns: 2,
    branch: 'main',
    prompt: 'Bump stripe to the latest version and fix what breaks',
  },
  {
    project: 'acme-api',
    model: 'claude-sonnet-5-5',
    ago: 11 * DAY,
    turns: 3,
    branch: 'main',
    title: 'Replace moment with date-fns',
    prompt: 'Replace moment with date-fns everywhere and remove the dependency',
  },
];

const jsonl = (records: object[]) => records.map((r) => JSON.stringify(r)).join('\n') + '\n';
const hex = (n: number, width: number) => n.toString(16).padStart(width, '0');
const id = (seed: number, n: number) => `${hex(seed + 1, 8)}-0000-4000-8000-${hex(n, 12)}`;

interface Action {
  kind: 'read' | 'edit' | 'run';
  file: string;
  before: string[];
  after: string[];
  command: string;
  output: string;
  failed: boolean;
  seconds: number;
}

/** What the agent does in one turn: look around, change files, run the tests. */
function plan(spec: Spec, rand: () => number): Action[] {
  const files = FILES[spec.project]!;
  const pick = () => files[Math.floor(rand() * files.length)]!;
  const python = spec.project === 'billing-worker';
  const explain = /do not change|Why does/.test(spec.prompt);
  const out: Action[] = [];
  const base = { before: [], after: [], command: '', output: '', failed: false };
  for (let i = 0; i < 2 + Math.floor(rand() * 4); i++) {
    out.push({ ...base, kind: 'read', file: pick(), seconds: 1 });
  }
  const edits = explain ? 0 : 1 + Math.floor(rand() * 4);
  for (let i = 0; i < edits; i++) {
    const n = 2 + Math.floor(rand() * 12);
    const line = (l: number) =>
      python ? `    total += line_${l}.amount` : `  const item${l} = await load(ids[${l}]);`;
    out.push({
      ...base,
      kind: 'edit',
      file: pick(),
      before: Array.from({ length: Math.ceil(n / 3) }, (_, l) => line(l)),
      after: Array.from({ length: n }, (_, l) => line(l + 20)),
      seconds: 2,
    });
  }
  const runs = 1 + Math.floor(rand() * 2);
  for (let i = 0; i < runs; i++) {
    const failed = edits > 0 && i === 0 && rand() < 0.35;
    const passed = 20 + Math.floor(rand() * 60);
    out.push({
      ...base,
      kind: 'run',
      file: '',
      command: python ? 'pytest -q' : 'pnpm test',
      output: failed ? `1 failed, ${passed} passed` : `${passed} passed`,
      failed,
      seconds: 8 + Math.floor(rand() * 40),
    });
  }
  return out;
}

/** Follow-up prompts after the first one. */
const FOLLOW_UPS = [
  'Looks good. Add a test for the edge case you mentioned.',
  'Run the whole suite again.',
  'Keep the old behavior behind a flag for now.',
  'Use the helper we already have instead of a new one.',
  'Commit this with a short message.',
];

function claudeSession(spec: Spec, seed: number): object[] {
  const rand = random(seed + 11);
  const cwd = `${DEMO_USER_HOME}/${spec.project}`;
  const sessionId = id(seed, 0);
  const records: object[] = [];
  let n = 0;
  let clock = 0;
  let context = 18_000;
  const base = (seconds: number) => ({
    uuid: id(seed, ++n),
    sessionId,
    cwd,
    version: '2.1.346',
    gitBranch: spec.branch ?? 'main',
    timestamp: (clock += seconds * 1_000),
  });
  const assistant = (block: object, seconds: number, output: number) => {
    const written = 400 + Math.floor(rand() * 2_500);
    records.push({
      ...base(seconds),
      type: 'assistant',
      message: {
        id: `msg_${seed}_${n}`,
        model: spec.model ?? 'claude-opus-5-5',
        content: [block],
        usage: {
          input_tokens: 4,
          output_tokens: output,
          cache_read_input_tokens: context,
          cache_creation_input_tokens: written,
          cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: written },
        },
      },
    });
    context += written + output;
  };
  const tool = (a: Action) => {
    const toolId = `toolu_${seed}_${n}`;
    const file = `${cwd}/${a.file}`;
    const at = 10 + Math.floor(rand() * 80);
    const call = {
      read: { name: 'Read', input: { file_path: file } },
      edit: {
        name: 'Edit',
        input: {
          file_path: file,
          old_string: a.before.join('\n'),
          new_string: a.after.join('\n'),
        },
      },
      run: { name: 'Bash', input: { command: a.command, description: 'Run the tests' } },
    }[a.kind];
    assistant({ type: 'tool_use', id: toolId, ...call }, 4 + Math.floor(rand() * 20), 180);
    const lines = [...a.before.map((l) => `-${l}`), ...a.after.map((l) => `+${l}`)];
    const hunk = {
      oldStart: at,
      oldLines: a.before.length,
      newStart: at,
      newLines: a.after.length,
      lines,
    };
    records.push({
      ...base(a.seconds),
      type: 'user',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: toolId,
            content: a.failed ? `Exit code 1\n${a.output}` : a.output || 'ok',
            is_error: a.failed,
          },
        ],
      },
      toolUseResult: a.kind === 'edit' ? { filePath: file, structuredPatch: [hunk] } : {},
    });
  };
  for (let t = 0; t < spec.turns; t++) {
    const content = t === 0 ? spec.prompt : FOLLOW_UPS[(t + seed) % FOLLOW_UPS.length]!;
    records.push({ ...base(60 + rand() * 200), type: 'user', message: { role: 'user', content } });
    assistant({ type: 'text', text: 'I will look at the code first.' }, 6, 90);
    for (const a of plan(spec, rand)) tool(a);
    assistant({ type: 'text', text: 'Done. The tests pass.' }, 9, 320);
  }
  if (spec.title) records.push({ type: 'ai-title', sessionId, aiTitle: spec.title });
  return records;
}

function codexSession(spec: Spec, seed: number): object[] {
  const rand = random(seed + 11);
  const cwd = `${DEMO_USER_HOME}/${spec.project}`;
  const records: object[] = [];
  let clock = 0;
  let calls = 0;
  const total = { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, total_tokens: 0 };
  const rec = (type: string, payload: object, seconds: number) =>
    records.push({ timestamp: (clock += seconds * 1_000), type, payload });
  const tokens = () => {
    const input = 16_000 + calls * 900;
    const last = { input_tokens: input, cached_input_tokens: input - 1_500, output_tokens: 240 };
    total.input_tokens += last.input_tokens;
    total.cached_input_tokens += last.cached_input_tokens;
    total.output_tokens += last.output_tokens;
    total.total_tokens = total.input_tokens + total.output_tokens;
    const info = { total_token_usage: { ...total }, last_token_usage: last };
    rec('event_msg', { type: 'token_count', info }, 0);
  };
  rec(
    'session_meta',
    { id: id(seed, 0), cwd, cli_version: '0.128.0', git: { branch: spec.branch ?? 'main' } },
    0,
  );
  rec('turn_context', { cwd, model: spec.model }, 0);
  const user = (text: string) => {
    const content = [{ type: 'input_text', text }];
    rec('response_item', { type: 'message', role: 'user', content }, 60 + rand() * 120);
  };
  for (let t = 0; t < spec.turns; t++) {
    user(t === 0 ? spec.prompt : FOLLOW_UPS[(t + seed) % FOLLOW_UPS.length]!);
    for (const a of plan(spec, rand)) {
      const call_id = `call_${seed}_${++calls}`;
      if (a.kind === 'edit') {
        const body = [...a.before.map((l) => `-${l}`), ...a.after.map((l) => `+${l}`)].join('\n');
        const input = `*** Begin Patch\n*** Update File: ${a.file}\n@@\n${body}\n*** End Patch\n`;
        const call = { type: 'custom_tool_call', call_id, name: 'apply_patch', input };
        rec('response_item', call, 8);
        const output = JSON.stringify({ output: 'Success.', metadata: { exit_code: 0 } });
        rec('response_item', { type: 'custom_tool_call_output', call_id, output }, 1);
      } else {
        const command = a.kind === 'run' ? a.command : `sed -n '1,120p' ${a.file}`;
        const args = JSON.stringify({ command, workdir: cwd });
        const call = { type: 'function_call', name: 'shell_command', arguments: args, call_id };
        rec('response_item', call, 6);
        const output = `Exit code: ${a.failed ? 1 : 0}\nWall time: ${a.seconds} seconds\nOutput:\n${a.output}\n`;
        rec('response_item', { type: 'function_call_output', call_id, output }, a.seconds);
      }
      tokens();
    }
    const content = [{ type: 'output_text', text: 'Done. The tests pass.' }];
    rec('response_item', { type: 'message', role: 'assistant', content }, 8);
    tokens();
  }
  return records;
}

function geminiSession(spec: Spec, seed: number): object[] {
  const rand = random(seed + 11);
  const cwd = `${DEMO_USER_HOME}/${spec.project}`;
  let clock = 0;
  let n = 0;
  const at = (seconds: number) => (clock += seconds * 1_000);
  const records: object[] = [];
  for (let t = 0; t < spec.turns; t++) {
    const text = t === 0 ? spec.prompt : FOLLOW_UPS[(t + seed) % FOLLOW_UPS.length]!;
    records.push({ id: `g${++n}`, timestamp: at(40), type: 'user', content: [{ text }] });
    const toolCalls = plan(spec, rand).map((a, i) => {
      const file_path = `${cwd}/${a.file}`;
      const base = { id: `t${n}_${i}`, status: a.failed ? 'error' : 'success' };
      const timestamp = at(a.seconds + 3);
      if (a.kind === 'read') {
        return { ...base, name: 'read_file', args: { file_path }, timestamp, result: [] };
      }
      if (a.kind === 'run') {
        const args = { command: a.command };
        return { ...base, name: 'run_shell_command', args, timestamp, resultDisplay: a.output };
      }
      const args = {
        file_path,
        old_string: a.before.join('\n'),
        new_string: a.after.join('\n'),
      };
      const header = `@@ -10,${a.before.length} +10,${a.after.length} @@`;
      const body = [...a.before.map((l) => `-${l}`), ...a.after.map((l) => `+${l}`)].join('\n');
      const fileDiff = `--- a\n+++ b\n${header}\n${body}\n`;
      const resultDisplay = { fileDiff, fileName: a.file, filePath: file_path };
      return { ...base, name: 'replace', args, timestamp, resultDisplay };
    });
    records.push({
      id: `g${++n}`,
      timestamp: at(12),
      type: 'gemini',
      content: 'Added it. The tests pass.',
      model: spec.model,
      tokens: { input: 24_000 + n * 2_000, output: 900, cached: 15_000, thoughts: 300, tool: 0 },
      toolCalls,
    });
  }
  return records;
}

/** Timestamps are written as milliseconds from the start. Move them so the session ends on time. */
function endAt<T>(records: T, end: number): T {
  let last = 0;
  JSON.stringify(records, (k, v: unknown) => {
    if (k === 'timestamp') last = Math.max(last, v as number);
    return v;
  });
  return JSON.parse(
    JSON.stringify(records, (k, v: unknown) =>
      k === 'timestamp' ? new Date(end - last + (v as number)).toISOString() : v,
    ),
  ) as T;
}

export interface DemoHome {
  claude: string;
  codex: string;
  gemini: string;
}

/** Folder names for the logs, in the way each agent lays them out under its own folder. */
export const demoFolders = (root: string): DemoHome => ({
  claude: path.join(root, '.claude'),
  codex: path.join(root, '.codex'),
  gemini: root,
});

/** Write all demo sessions under `root`. Returns the log files, newest session first. */
export function writeDemoHome(root: string): string[] {
  const home = demoFolders(root);
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
    return file;
  };
  return SPECS.map((spec, seed) => {
    const end = DEMO_NOW - spec.ago * MIN;
    if (spec.agent === 'codex') {
      const day = new Date(end).toISOString().slice(0, 10).split('-');
      const name = `rollout-${day.join('-')}T10-00-00-${id(seed, 0)}.jsonl`;
      const file = path.join(home.codex, 'sessions', ...day, name);
      return write(file, jsonl(endAt(codexSession(spec, seed), end)));
    }
    if (spec.agent === 'gemini') {
      const messages = endAt(geminiSession(spec, seed), end) as { timestamp: string }[];
      const dir = path.join(home.gemini, '.gemini', 'tmp', spec.project);
      write(path.join(dir, '.project_root'), `${DEMO_USER_HOME}/${spec.project}`);
      const session = {
        sessionId: id(seed, 0),
        projectHash: spec.project,
        startTime: messages[0]!.timestamp,
        lastUpdated: new Date(end).toISOString(),
        messages,
      };
      return write(
        path.join(dir, 'chats', `session-demo-${seed}.json`),
        JSON.stringify(session, null, 2),
      );
    }
    const cwd = `${DEMO_USER_HOME}/${spec.project}`;
    const base = path.join(home.claude, 'projects', cwd.replaceAll('/', '-'), id(seed, 0));
    if (!spec.featured) return write(`${base}.jsonl`, jsonl(endAt(claudeSession(spec, seed), end)));
    const { main, agent, agentId, agentMeta } = featuredSession({
      sessionId: id(seed, 0),
      cwd,
      branch: spec.branch!,
      title: spec.title!,
      prompt: spec.prompt,
    });
    const [mainLog, agentLog] = endAt([main, agent], end) as [object[], object[]];
    write(path.join(base, 'subagents', `agent-${agentId}.jsonl`), jsonl(agentLog));
    write(path.join(base, 'subagents', `agent-${agentId}.meta.json`), JSON.stringify(agentMeta));
    return write(`${base}.jsonl`, jsonl(mainLog));
  });
}
