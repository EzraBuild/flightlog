import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Session, Step, ToolStep } from '../../src/core/model';
import { loadSession } from '../../src/node/load';
import { mapLimit } from '../../src/node/subagents';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'flightlog-sub-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let clock = Date.parse('2026-01-01T00:00:00Z');
const stamp = () => new Date((clock += 1000)).toISOString();
const common = () => ({ sessionId: 's', cwd: '/home/dev/app', timestamp: stamp() });

/** An assistant record with one tool call. */
const call = (uuid: string, id: string, name: string, input: object, msg = `msg_${id}`) => ({
  ...common(),
  type: 'assistant',
  uuid,
  message: {
    id: msg,
    model: 'claude-opus-5-5',
    content: [{ type: 'tool_use', id, name, input }],
    usage: { input_tokens: 10, output_tokens: 100 },
  },
});
const result = (uuid: string, id: string, extra: object = {}) => ({
  ...common(),
  type: 'user',
  uuid,
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] },
  toolUseResult: extra,
});
const started = (uuid: string, id: string, agentId: string) => result(uuid, id, { agentId });

type Agents = Record<string, { records: object[]; meta?: object }>;
let n = 0;
async function load(main: object[], agents: Agents): Promise<Session> {
  const file = path.join(tmp, `s${n++}.jsonl`);
  const jsonl = (rows: object[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
  writeFileSync(file, jsonl(main));
  const dir = path.join(file.replace(/\.jsonl$/, ''), 'subagents');
  mkdirSync(dir, { recursive: true });
  for (const [id, a] of Object.entries(agents)) {
    writeFileSync(path.join(dir, `agent-${id}.jsonl`), jsonl(a.records));
    if (a.meta) writeFileSync(path.join(dir, `agent-${id}.meta.json`), JSON.stringify(a.meta));
  }
  return loadSession({ agent: 'claude-code', file });
}

const tools = (steps: Step[]) => steps.filter((s): s is ToolStep => s.kind === 'tool');
const flat = (steps: Step[]): ToolStep[] =>
  tools(steps).flatMap((t) => [t, ...flat(t.subagent?.steps ?? [])]);
const output = (s: Session) => flat(s.steps).reduce((sum, t) => sum + (t.usage?.output ?? 0), 0);

describe('Claude Code subagents', () => {
  it('attaches nested subagents at any depth', async () => {
    const s = await load(
      [call('m1', 't1', 'Agent', { description: 'outer' }), started('m2', 't1', 'a1')],
      {
        // Sorted before its parent, and without depth metadata.
        a0: { records: [call('c1', 't3', 'Bash', { command: 'deep' }), result('c2', 't3')] },
        a1: {
          records: [call('b1', 't2', 'Agent', { description: 'inner' }), started('b2', 't2', 'a0')],
        },
      },
    );
    expect(flat(s.steps).map((t) => t.title)).toEqual(['outer', 'inner', 'deep']);
    expect(s.warnings.notes).toEqual([]);
  });

  it('attaches subagents started by tools other than Agent', async () => {
    const s = await load(
      [call('m1', 't1', 'Skill', { skill: 'review' }), started('m2', 't1', 'a1')],
      { a1: { records: [call('b1', 't2', 'Bash', { command: 'ls' }), result('b2', 't2')] } },
    );
    expect(tools(s.steps)[0]!.subagent).toMatchObject({ agentId: 'a1', link: 'result' });
  });

  it('uses the metadata file when no tool result names the agent', async () => {
    const s = await load([call('m1', 't1', 'Agent', { description: 'd' }), result('m2', 't1')], {
      a1: {
        records: [call('b1', 't2', 'Bash', { command: 'ls' })],
        meta: { toolUseId: 't1', description: 'Scan docs', agentType: 'Explore', spawnDepth: 1 },
      },
    });
    expect(tools(s.steps)[0]!.subagent).toMatchObject({
      link: 'meta',
      label: 'Scan docs',
      agentType: 'Explore',
    });
  });

  it('shows unmatched subagents by start time and says so', async () => {
    const before = call('m1', 't1', 'Bash', { command: 'first' });
    const lost = [call('b1', 't9', 'Bash', { command: 'lost work' })];
    const after = call('m2', 't2', 'Bash', { command: 'second' });
    const s = await load([before, after], {
      a1: { records: lost, meta: { toolUseId: 'gone', description: 'Lost run' } },
    });
    expect(tools(s.steps).map((t) => t.title)).toEqual(['first', 'Lost run', 'second']);
    expect(tools(s.steps)[1]!.subagent).toMatchObject({ link: 'unmatched' });
    expect(s.warnings.notes[0]).toContain('1 subagent run has no matching tool call');
  });

  it('does not count history a fork copied from its parent', async () => {
    const history = [call('m1', 't1', 'Bash', { command: 'shared' }), result('m2', 't1')];
    const s = await load(
      [...history, call('m3', 't2', 'Agent', { description: 'fork' }), started('m4', 't2', 'f1')],
      {
        f1: {
          records: [...history, call('b1', 't3', 'Bash', { command: 'own work' })],
          meta: { isFork: true, toolUseId: 't2', spawnDepth: 1 },
        },
      },
    );
    expect(flat(s.steps).map((t) => t.title)).toEqual(['shared', 'fork', 'own work']);
    expect(output(s)).toBe(300);
  });

  it('survives agents that point at each other', async () => {
    const s = await load([call('m1', 't1', 'Bash', { command: 'main' })], {
      a1: { records: [call('b1', 'x1', 'Agent', {}), started('b2', 'x1', 'a2')] },
      a2: { records: [call('c1', 'x2', 'Agent', {}), started('c2', 'x2', 'a1')] },
    });
    const ids = flat(s.steps).flatMap((t) =>
      t.subagent?.steps.length ? [t.subagent.agentId] : [],
    );
    expect(ids.sort()).toEqual(['a1', 'a2']);
  });

  it('reports a transcript that is missing on disk', async () => {
    const s = await load(
      [call('m1', 't1', 'Agent', { description: 'gone' }), started('m2', 't1', 'nope')],
      {},
    );
    expect(s.warnings.notes).toEqual(['1 subagent transcript is missing on disk.']);
  });
});

describe('mapLimit', () => {
  it('keeps order and never exceeds the limit', async () => {
    let active = 0;
    let peak = 0;
    const out = await mapLimit([5, 1, 4, 2, 3], 2, async (x) => {
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, x));
      active--;
      return x * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30]);
    expect(peak).toBe(2);
  });
});
