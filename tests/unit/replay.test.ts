import { describe, expect, it } from 'vitest';
import type { AgentInfo } from '../../src/core/api';
import { buildTree, filesAt, touchFinder, type TreeNode } from '../../src/core/files';
import type { FileChange, Step, ToolStep } from '../../src/core/model';
import { makeReel, markOf, playedGap, stepAt, suggestedSpeed } from '../../src/core/replay';
import { emptyStats } from '../../src/core/stats';
import { flatten, upTo } from '../../src/viewer/timeline/rows';

const MIN = 60_000;
const at = (ts: number | null): Step => ({
  kind: 'message',
  id: `m${ts}`,
  ts,
  text: { text: '' },
});
const tool = (part: Partial<ToolStep>): ToolStep => ({
  kind: 'tool',
  id: 't',
  ts: null,
  toolId: 'id',
  name: 'Edit',
  category: 'edit',
  title: '',
  input: { text: '' },
  status: 'ok',
  changes: [],
  ...part,
});
const change = (path: string, added: number, removed = 0): FileChange => ({
  path,
  op: 'modify',
  added,
  removed,
  hunks: [],
  source: 'patch',
});

describe('replay timing', () => {
  it('plays short gaps as they were and caps long ones', () => {
    expect(playedGap(0)).toBe(150);
    expect(playedGap(-5)).toBe(150);
    expect(playedGap(700)).toBe(700);
    expect(playedGap(5_000)).toBeGreaterThan(playedGap(2_000));
    expect(playedGap(8 * 60 * MIN)).toBe(4_000);
  });

  it('gives every step a start, also without times or out of order', () => {
    const reel = makeReel([at(0), at(500), at(null), at(400), at(900)]);
    expect(reel.starts).toEqual([0, 500, 650, 800, 1_200]);
    expect(reel.length).toBe(2_000);
    expect(makeReel([])).toEqual({ starts: [], length: 0 });
  });

  it('finds the step at a moment', () => {
    const reel = makeReel([at(0), at(500), at(1_000)]);
    expect([0, 499, 500, 999, 1_000, 99_999].map((t) => stepAt(reel, t))).toEqual([
      0, 0, 1, 1, 2, 2,
    ]);
    expect(stepAt(makeReel([]), 5)).toBe(-1);
  });

  it('suggests a speed that does not take forever', () => {
    const steps = (n: number) => Array.from({ length: n }, (_, i) => at(i * MIN));
    expect(suggestedSpeed(makeReel(steps(10)))).toBe(1);
    expect(suggestedSpeed(makeReel(steps(60)))).toBe(5);
    expect(suggestedSpeed(makeReel(steps(10_000)))).toBe(20);
  });

  it('marks what matters on the bar', () => {
    expect(markOf(tool({ status: 'error', changes: [change('a', 1)] }))).toBe('error');
    expect(markOf(tool({ changes: [change('a', 1)] }))).toBe('change');
    expect(markOf(tool({}))).toBe('step');
    expect(markOf(at(0))).toBe('step');
  });

  it('shows rows up to a step, with the subagent steps that belong to it', () => {
    const host = tool({
      id: 'host',
      subagent: { agentId: 'a', label: '', link: 'result', steps: [at(1), at(2)] },
    });
    const rows = flatten([at(0), host, at(3)], new Set(['a']), new Map());
    expect(rows.map((r) => r.root)).toEqual([0, 1, 1, 1, 2]);
    expect(upTo(rows, 0)).toHaveLength(1);
    expect(upTo(rows, 1)).toHaveLength(4);
    expect(upTo(rows, 2)).toBe(rows);
    expect(upTo(rows, -1)).toHaveLength(0);
  });
});

describe('files of a session', () => {
  it('counts changes and reads up to a step', () => {
    const steps = [
      tool({ category: 'read', readPaths: ['src/a.ts'] }),
      tool({ changes: [change('/app/src/a.ts', 3, 1)] }),
      tool({ changes: [change('/app/src/a.ts', 2), change('/app/b.ts', 1)] }),
    ];
    const touches = steps.map(touchFinder({}, '/app'));
    expect(filesAt(touches, 0).get('/app/src/a.ts')).toMatchObject({ reads: 1, changes: 0 });
    expect(filesAt(touches, 1).get('/app/src/a.ts')).toMatchObject({ added: 3, removed: 1 });
    expect(filesAt(touches, 2).get('/app/src/a.ts')).toMatchObject({
      added: 5,
      changes: 2,
      last: 2,
    });
    expect(filesAt(touches, 99).size).toBe(2);
    expect(filesAt(touches, -1).size).toBe(0);
  });

  it('gives a step the files of the subagents it started, at any depth', () => {
    const files = (path: string): AgentInfo['stats'] => ({
      ...emptyStats(),
      files: { [path]: { added: 1, removed: 0 } },
    });
    const agents: Record<string, AgentInfo> = {
      a: { parent: null, stats: files('/app/a.ts') },
      b: { parent: 'a', stats: files('/app/b.ts') },
      other: { parent: null, stats: files('/app/other.ts') },
      // Broken metadata must not loop forever.
      x: { parent: 'y', stats: null },
      y: { parent: 'x', stats: null },
    };
    const host = (agentId: string) =>
      tool({ subagent: { agentId, label: '', steps: [], link: 'result', unloaded: true } });
    const touched = touchFinder(agents, '/app');
    expect(touched(host('a')).map((t) => t.path)).toEqual(['/app/a.ts', '/app/b.ts']);
    expect(touched(host('x'))).toEqual([]);
    // Already loaded (exports, older logs): its own steps say what it changed.
    const steps = [tool({ changes: [change('/app/c.ts', 1)] })];
    const loaded = tool({ subagent: { agentId: 'a', label: '', steps, link: 'result' } });
    expect(touched(loaded).map((t) => t.path)).toEqual(['/app/c.ts']);
  });

  const draw = (nodes: TreeNode[], depth = 0): string[] =>
    nodes.flatMap((n) => [
      `${'  '.repeat(depth)}${n.name}${n.path === null ? '/' : ''}`,
      ...draw(n.children, depth + 1),
    ]);

  it('draws a tree: folders first, empty levels joined, files elsewhere apart', () => {
    const paths = [
      '/app/src/db/queries/orders.ts',
      '/app/src/db/queries/Refunds.ts',
      '/app/README.md',
      '/home/dev/.config/tool.json',
      '/etc/hosts',
    ];
    const tree = buildTree(paths, '/app', (p) => p.replace('/home/dev', '~'));
    expect(draw(tree)).toEqual([
      'src/db/queries/',
      '  orders.ts',
      '  Refunds.ts',
      'README.md',
      '/etc/',
      '  hosts',
      '~/.config/',
      '  tool.json',
    ]);
  });

  it('handles Windows paths', () => {
    const tree = buildTree(['C:/app/src/a.ts', 'D:/other/b.ts'], 'c:\\app');
    expect(draw(tree)).toEqual(['src/', '  a.ts', 'D:/other/', '  b.ts']);
    expect(tree[0]!.children[0]!.path).toBe('C:/app/src/a.ts');
  });
});
