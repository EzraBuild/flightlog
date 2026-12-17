import { describe, expect, it } from 'vitest';
import type { RowTotals, SessionRow } from '../../src/core/api';
import {
  applyView,
  DEFAULT_VIEW,
  listProjects,
  sumTotals,
  type View,
} from '../../src/viewer/sessions/view';

const totals = (t: Partial<RowTotals> = {}): RowTotals => ({
  activeMs: 0,
  tokens: 0,
  costUsd: 0,
  unpriced: 0,
  files: 0,
  added: 0,
  removed: 0,
  commands: 0,
  commandsFailed: 0,
  errors: 0,
  subagents: 0,
  ...t,
});
const row = (key: string, r: Partial<SessionRow> = {}): SessionRow => ({
  key,
  agent: 'claude-code',
  state: 'ready',
  title: key,
  cwd: '/home/dev/app',
  branch: null,
  startedAt: 0,
  endedAt: 0,
  models: [],
  totals: totals(),
  corruptLines: 0,
  ...r,
});
const keys = (rows: SessionRow[], view: Partial<View>) =>
  applyView(rows, { ...DEFAULT_VIEW, ...view }).map((r) => r.key);

describe('listProjects', () => {
  it('groups by folder, most recently used first', () => {
    const projects = listProjects([
      row('a', { cwd: '/home/dev/old', endedAt: 1 }),
      row('b', { cwd: '/home/dev/new', endedAt: 3 }),
      row('c', { cwd: '/home/dev/old', endedAt: 2 }),
      row('d', { cwd: null }),
    ]);
    expect(projects.map((p) => [p.name, p.count])).toEqual([
      ['new', 1],
      ['old', 2],
      ['No folder', 1],
    ]);
  });

  it('tells folders with the same name apart', () => {
    const projects = listProjects([
      row('a', { cwd: '/work/api' }),
      row('b', { cwd: '/home/api' }),
      row('c', { cwd: '/home/web' }),
    ]);
    expect(projects.map((p) => p.name).sort()).toEqual(['home/api', 'web', 'work/api']);
  });

  it('sees one Windows folder in all its spellings', () => {
    const spellings = ['C:\\Work\\App', 'c:\\work\\app', 'C:/work/app/'];
    expect(listProjects(spellings.map((cwd) => row(cwd, { cwd })))).toHaveLength(1);
    const linux = ['/work/App', '/work/app'];
    expect(listProjects(linux.map((cwd) => row(cwd, { cwd })))).toHaveLength(2);
  });
});

describe('applyView', () => {
  it('needs every word, anywhere in title, folder, branch, agent or model', () => {
    const rows = [
      row('fix login', { branch: 'auth', models: ['claude-opus-5-5'] }),
      row('fix logout', { agent: 'codex' }),
    ];
    expect(keys(rows, { text: 'FIX opus' })).toEqual(['fix login']);
    expect(keys(rows, { text: ' codex  log ' })).toEqual(['fix logout']);
    expect(keys(rows, { text: 'fix nothing' })).toEqual([]);
  });

  it('puts sessions without a value last, in both directions', () => {
    const rows = [
      row('reading', { totals: null }),
      row('cheap', { totals: totals({ costUsd: 1 }) }),
      row('no price', { totals: totals({ unpriced: 10 }) }),
      row('expensive', { totals: totals({ costUsd: 9 }) }),
    ];
    const cost = (desc: boolean) => keys(rows, { sort: 'cost', desc });
    expect(cost(true)).toEqual(['expensive', 'cheap', 'reading', 'no price']);
    expect(cost(false)).toEqual(['cheap', 'expensive', 'reading', 'no price']);
  });

  it('puts the newest first when values are equal', () => {
    const rows = [row('old', { endedAt: 1 }), row('new', { endedAt: 2 })];
    expect(keys(rows, { sort: 'errors' })).toEqual(['new', 'old']);
    expect(keys(rows, { sort: 'errors', desc: false })).toEqual(['new', 'old']);
  });
});

it('adds up what is known and counts what is not', () => {
  const rows = [
    row('a', { totals: totals({ costUsd: 1.5, tokens: 10, added: 3 }) }),
    row('b', { totals: totals({ costUsd: 2, tokens: 5, removed: 4, unpriced: 5 }) }),
    row('c', { totals: null }),
  ];
  expect(sumTotals(rows)).toEqual({
    activeMs: 0,
    tokens: 15,
    costUsd: 3.5,
    unpriced: 5,
    added: 3,
    removed: 4,
    missing: 1,
  });
});
