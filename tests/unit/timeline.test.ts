import { describe, expect, it } from 'vitest';
import type { AgentInfo } from '../../src/core/api';
import { commandOf, labelOf, titleOf } from '../../src/core/describe';
import { languageOfFence, languageOfFile } from '../../src/core/languages';
import type { FileChange, Step, ToolStep } from '../../src/core/model';
import { emptyStats } from '../../src/core/stats';
import { findPattern, outputLines } from '../../src/core/text';
import { parseRoute, sessionHref } from '../../src/viewer/route';
import {
  closedRuns,
  countFilters,
  flatten,
  matches,
  previewWindow,
  visibleRows,
  type Run,
} from '../../src/viewer/timeline/rows';

let n = 0;
const tool = (part: Partial<ToolStep>): ToolStep => ({
  kind: 'tool',
  id: `t${++n}`,
  ts: null,
  toolId: `id${n}`,
  name: 'Bash',
  category: 'bash',
  title: 'ls',
  input: { text: '{"command":"ls"}' },
  status: 'ok',
  changes: [],
  ...part,
});
const prompt = (text: string, ts: number | null = null): Step => ({
  kind: 'prompt',
  id: `p${++n}`,
  ts,
  text: { text },
  images: 0,
});
const change = (path: string, lines: string[]): FileChange => ({
  path,
  op: 'modify',
  added: 1,
  removed: 0,
  hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines }],
  source: 'patch',
});
const none = new Set<string>();

describe('timeline rows', () => {
  const inner = tool({ id: 'inner', status: 'error' });
  const host = tool({
    id: 'host',
    category: 'agent',
    subagent: { agentId: 'a1', label: 'Look', steps: [], link: 'result', unloaded: true },
  });
  const steps = [prompt('Fix it'), host, tool({ id: 'after' })];
  const runs = new Map<string, Run>([
    ['a1', { state: 'ready', steps: [prompt('Subtask'), inner] }],
  ]);

  it('puts the steps of an opened subagent under the step that started it', () => {
    expect(flatten(steps, none, runs)).toHaveLength(3);
    const rows = flatten(steps, new Set(['a1']), runs);
    expect(rows.map((r) => [r.step.id, r.depth]).slice(1)).toEqual([
      ['host', 0],
      [expect.any(String), 1],
      ['inner', 1],
      ['after', 0],
    ]);
    // Still loading: only the step itself.
    const loading = new Map<string, Run>([['a1', { state: 'loading' }]]);
    expect(flatten(steps, new Set(['a1']), loading)).toHaveLength(3);
  });

  it('mentions pauses, counted from the end of the step before', () => {
    const long = tool({ ts: 0, durationMs: 10 * 60_000 });
    const rows = flatten([long, prompt('a', 11 * 60_000), prompt('b', 20 * 60_000)], none, runs);
    expect(rows.map((r) => r.pauseMs)).toEqual([0, 0, 9 * 60_000]);
  });

  it('filters by kind, and keeps a closed subagent that has what is asked for', () => {
    const stats = { ...emptyStats(), errors: 1 };
    const agents: Record<string, AgentInfo> = { a1: { parent: null, stats } };
    const closed = flatten(steps, none, runs);
    expect(countFilters(closed, agents, none)).toEqual({
      all: 3,
      prompts: 1,
      edits: 0,
      commands: 1,
      errors: 1,
    });
    const errors = visibleRows(closed, { filter: 'errors', query: '', file: null }, agents, none);
    expect(errors.map((r) => r.step.id)).toEqual(['host']);
    // Opened: the failed step itself is there, so the step that started it is not needed.
    const open = new Set(['a1']);
    const rows = flatten(steps, open, runs);
    const shown = visibleRows(rows, { filter: 'errors', query: '', file: null }, agents, open);
    expect(shown.map((r) => r.step.id)).toEqual(['inner']);
    expect(
      visibleRows(rows, { filter: 'prompts', query: '', file: null }, agents, open),
    ).toHaveLength(1);
    expect(closedRuns(closed, none)).toBe(1);
    expect(closedRuns(rows, open)).toBe(0);
  });

  it('searches commands, output, file names and changed lines, as plain text', () => {
    const step = tool({
      category: 'edit',
      title: 'src/auth.ts',
      output: { text: 'Updated (1.5s)' },
      changes: [change('/x/src/auth.ts', ['+const Limit = 3;'])],
    });
    for (const q of ['AUTH.ts', 'limit = 3', '(1.5s)', '"command"']) {
      expect(matches(step, findPattern(q)!), q).toBe(true);
    }
    expect(matches(step, findPattern('auth.*ts')!)).toBe(false);
    expect(findPattern('   ')).toBeNull();
    expect(
      visibleRows(flatten([step], none, runs), { filter: 'all', query: 'x', file: null }, {}, none),
    ).toHaveLength(1);
  });

  it('previews the start, the end, or the first match', () => {
    const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`);
    expect(previewWindow(lines, 10, null)).toEqual({ start: 0, end: 10 });
    expect(previewWindow(lines, 10, null, true)).toEqual({ start: 90, end: 100 });
    expect(previewWindow(lines, 10, /line 50$/)).toEqual({ start: 48, end: 58 });
    expect(previewWindow(lines, 10, /line 99$/)).toEqual({ start: 90, end: 100 });
    expect(previewWindow(lines, 10, /line 5$/)).toEqual({ start: 0, end: 10 });
    expect(previewWindow(['a'], 10, null, true)).toEqual({ start: 0, end: 1 });
  });
});

describe('words for steps', () => {
  it('shows the full command, also when the input was cut', () => {
    const command = 'cd app &&\n  pnpm test';
    expect(commandOf(tool({ input: { text: JSON.stringify({ command }) } }))).toBe(command);
    expect(commandOf(tool({ input: { text: '{"command":"cut he' }, title: 'cut' }))).toBe('cut');
    expect(commandOf(tool({ input: { text: '{"cmd":["bash","-lc","ls -la"]}' } }))).toBe('ls -la');
  });

  it('has a label and a title for every kind of step', () => {
    const at = { id: 'x', ts: null };
    expect(labelOf({ ...at, kind: 'unknown', recordType: 'new', preview: { text: '' } })).toBe(
      'Unknown',
    );
    expect(
      labelOf({ ...at, kind: 'system', subtype: 'constructor', level: 'info', text: { text: '' } }),
    ).toBe('Event');
    expect(titleOf({ ...at, kind: 'thinking', hidden: true, text: { text: '' } })).toMatch(/log/);
  });
});

describe('text from terminals', () => {
  it('drops colour codes and keeps the last state of redrawn lines', () => {
    expect(
      outputLines('\u001b[32mok\u001b[0m\r\n\u001b]8;;http://x\u0007link\u001b]8;;\u0007'),
    ).toEqual(['ok', 'link']);
    expect(outputLines('10%\r50%\r100%\ndone\n\n')).toEqual(['100%', 'done']);
    expect(outputLines('working\r')).toEqual(['working']);
    expect(outputLines('\n\nstart')).toEqual(['start']);
    expect(outputLines('')).toEqual(['']);
  });
});

describe('languages', () => {
  it('finds the grammar for a file or a code fence', () => {
    expect(languageOfFile('C:\\app\\src\\main.TS')).toBe('tsx');
    expect(languageOfFile('/app/Dockerfile')).toBe('docker');
    expect(languageOfFile('/app/LICENSE')).toBeNull();
    expect(languageOfFile('/app/.constructor')).toBeNull();
    expect(languageOfFence('ts title="a.ts"')).toBe('tsx');
    expect(languageOfFence('bash')).toBe('shellscript');
    expect(languageOfFence('')).toBeNull();
  });
});

describe('addresses', () => {
  it('reads and writes session and step links', () => {
    expect(parseRoute('')).toEqual({ page: 'list' });
    expect(parseRoute('#/nothing/here')).toEqual({ page: 'list' });
    const href = sessionHref('abc', 'agent-1.s/2');
    expect(parseRoute(href)).toEqual({ page: 'session', key: 'abc', step: 'agent-1.s/2' });
    expect(parseRoute('#/session/abc/%')).toEqual({ page: 'session', key: 'abc', step: null });
  });
});

describe('the way to a step inside subagents', () => {
  it('follows the parents of loaded-on-demand subagents, or finds the way down', async () => {
    const { agentPath } = await import('../../src/viewer/session/agentPath');
    const agents = {
      b: { parent: 'a', stats: null },
      a: { parent: null, stats: null },
    };
    expect(agentPath('b.s3', agents, [])).toEqual(['a', 'b']);
    expect(agentPath('s3', agents, [])).toEqual([]);
    const inner = tool({
      id: 'c.s1',
      subagent: { agentId: 'd', label: '', link: 'result', steps: [] },
    });
    const host = tool({
      id: 'h',
      subagent: { agentId: 'c', label: '', link: 'result', steps: [inner] },
    });
    expect(agentPath('d.s9', {}, [host])).toEqual(['c', 'd']);
    expect(agentPath('zz.s1', {}, [host])).toEqual([]);
  });
});
