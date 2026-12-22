import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Step, ToolStep } from '../../src/core/model';
import {
  findInIndex,
  findInSteps,
  HITS_PER_SESSION,
  indexSteps,
  mergeHits,
  snippet,
  type SearchEvent,
} from '../../src/core/search';
import { findPattern } from '../../src/core/text';
import { SessionIndex } from '../../src/node/index-store';
import { mightContain, search } from '../../src/node/search';
import { DEMO_USER_HOME, demoFolders, writeDemoHome } from '../support/demo-home';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'flightreel-search-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const bash = (id: string, command: string, output = ''): ToolStep => ({
  kind: 'tool',
  id,
  ts: 0,
  toolId: id,
  name: 'Bash',
  category: 'bash',
  title: command,
  input: { text: JSON.stringify({ command }) },
  output: { text: output },
  status: 'ok',
  changes: [],
});
const edit = (id: string, file: string): ToolStep => ({
  ...bash(id, ''),
  name: 'Edit',
  category: 'edit',
  title: file,
  changes: [{ path: file, op: 'modify', added: 1, removed: 0, hunks: [], source: 'patch' }],
});
const prompt = (id: string, text: string): Step => ({
  kind: 'prompt',
  id,
  ts: 0,
  text: { text },
  images: 0,
});

describe('finding steps', () => {
  const steps: Step[] = [
    prompt('p', 'Why does auth.ts fail?'),
    edit('e', '/app/src/auth.ts'),
    bash('b', 'pnpm test auth', 'all fine in auth.ts'),
  ];
  const find = (q: string, kind: Parameters<typeof findInSteps>[2]) =>
    findInSteps(steps, findPattern(q)!, kind, '/app').hits.map((h) => [h.stepId, h.text]);

  it('looks only where the kind of search says', () => {
    expect(find('auth.ts', 'files')).toEqual([['e', 'src/auth.ts']]);
    expect(find('AUTH', 'commands')).toEqual([['b', 'pnpm test auth']]);
    expect(find('auth.ts', 'prompts')).toEqual([['p', 'Why does auth.ts fail?']]);
    expect(find('auth.ts', 'messages')).toEqual([]);
    expect(find('auth.ts', 'all').map(([id]) => id)).toEqual(['p', 'e', 'b']);
  });

  it('lists a few steps per session and counts the rest', () => {
    const many = Array.from({ length: 12 }, (_, i) => bash(`b${i}`, `make target-${i}`));
    const { hits, more } = findInSteps(many, findPattern('make')!, 'commands');
    expect(hits).toHaveLength(HITS_PER_SESSION);
    expect(more).toBe(12 - HITS_PER_SESSION);
  });

  it('cuts long text down to the part around the match, on one line', () => {
    const text = `${'a'.repeat(300)}\nthe match\n${'b'.repeat(300)}`;
    const cut = snippet(text, /match/i);
    expect(cut).toMatch(/^…a+ the match b+…$/);
    expect(cut.length).toBeLessThan(230);
    expect(snippet('short', /nope/)).toBe('');
  });
});

describe('reading logs', () => {
  it('skips logs without the words, as JSON stores them', async () => {
    const file = path.join(tmp, 'log.jsonl');
    writeFileSync(file, JSON.stringify({ text: 'say "hello"\n\tworld' }) + '\n');
    expect(await mightContain(file, 'HELLO')).toBe(true);
    expect(await mightContain(file, 'say "hello"')).toBe(true);
    expect(await mightContain(file, 'goodbye')).toBe(false);
    // Not plain ASCII: always read, never missed.
    expect(await mightContain(file, 'grüße')).toBe(true);
  });

  it('streams sessions with matches, newest first, and says when it is done', async () => {
    writeDemoHome(tmp);
    const home = demoFolders(tmp);
    const index = new SessionIndex({
      roots: {
        claude: path.join(home.claude, 'projects'),
        codex: path.join(home.codex, 'sessions'),
        gemini: path.join(home.gemini, '.gemini', 'tmp'),
      },
      home: path.join(tmp, 'cache'),
    });
    const entries = await index.open();
    const events: SearchEvent[] = [];
    await search(entries, 'webhooks.ts', 'files', (e) => events.push(e));
    const sessions = events.filter((e) => e.type === 'session');
    expect(sessions.length).toBeGreaterThan(0);
    for (const s of sessions) expect(s.hits[0]!.text).toBe('src/routes/webhooks.ts');
    expect(sessions[0]).toMatchObject({ cwd: `${DEMO_USER_HOME}/acme-api` });
    expect(events.at(-1)).toMatchObject({ type: 'done', sessions: sessions.length });
    expect(events.filter((e) => e.type === 'progress').at(-1)).toMatchObject({
      done: 16,
      total: 16,
    });

    const stop = new AbortController();
    stop.abort();
    const none: SearchEvent[] = [];
    await search(entries, 'pnpm', 'all', (e) => none.push(e), { signal: stop.signal });
    expect(none).toEqual([]);
  });
});

describe('the search index', () => {
  const steps: Step[] = [
    prompt('p', 'Why does auth.ts fail?'),
    edit('e', '/app/src/auth.ts'),
    bash('b', 'pnpm test auth', 'secret output words'),
    { ...bash('a1.s4', 'git log --oneline'), agentId: 'a1' },
  ];

  it('keeps prompts, commands, files and titles, but not output', () => {
    const indexed = indexSteps(steps);
    expect(indexed.map((e) => e.s)).toEqual(['p', 'e', 'b', 'a1.s4']);
    expect(JSON.stringify(indexed)).not.toContain('secret output words');
    const find = (q: string, kind: Parameters<typeof findInIndex>[2]) =>
      findInIndex(indexed, findPattern(q)!, kind, '/app').hits.map((h) => [h.stepId, h.text]);
    expect(find('auth.ts', 'files')).toEqual([['e', 'src/auth.ts']]);
    expect(find('git log', 'commands')).toEqual([['a1.s4', 'git log --oneline']]);
    expect(find('auth', 'all').map(([id]) => id)).toEqual(['p', 'e', 'b']);
    expect(find('secret output', 'all')).toEqual([]);
  });

  it('merges results from the index and the log without a step twice', () => {
    const hit = (stepId: string, ts: number) => ({
      stepId,
      ts,
      label: 'Run',
      text: '',
      failed: false,
    });
    const base = { key: 'k', agent: 'claude-code' as const, title: 't', cwd: null, endedAt: null };
    const merged = mergeHits(
      { ...base, hits: [hit('a', 3), hit('b', 1)], more: 0 },
      { ...base, hits: [hit('b', 1), hit('c', 2)], more: 4 },
    );
    expect(merged.hits.map((h) => h.stepId)).toEqual(['b', 'c', 'a']);
    expect(merged.more).toBe(4);
  });

  it('is written while the list reads, and answers with steps of subagents too', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'flightreel-search-index-'));
    writeDemoHome(root);
    const home = demoFolders(root);
    const cache = path.join(root, 'cache');
    const index = new SessionIndex({
      roots: {
        claude: path.join(home.claude, 'projects'),
        codex: path.join(home.codex, 'sessions'),
        gemini: path.join(home.gemini, '.gemini', 'tmp'),
      },
      home: cache,
    });
    await index.open();
    await index.refresh();
    expect(readdirSync(path.join(cache, 'search'))).toHaveLength(16);
    const events: SearchEvent[] = [];
    await search(
      [...index.entries.values()],
      'git log --oneline',
      'commands',
      (e) => events.push(e),
      {
        home: cache,
      },
    );
    const sessions = events.filter((e) => e.type === 'session');
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.hits[0]!.stepId).toMatch(/^a7c41e09b2d83f516\./);
    // No log was read: the index answered.
    expect(events.some((e) => e.type === 'progress')).toBe(false);
    rmSync(root, { recursive: true, force: true });
  });
});
