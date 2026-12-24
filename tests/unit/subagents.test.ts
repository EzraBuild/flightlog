import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Session, Step, ToolStep } from '../../src/core/model';
import { loadSession } from '../../src/node/load';
import { OpenSession } from '../../src/node/open';
import { mapLimit } from '../../src/node/subagents';
import { expandAll } from '../support/expand';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'flightreel-sub-'));
// Built by pnpm build. CI builds before the unit tests, so the workers are always checked there.
const agentWorker = path.join(import.meta.dirname, '../../dist/agent-worker.mjs');
if (process.env.CI && !existsSync(agentWorker))
  throw new Error('dist/agent-worker.mjs is missing: build first');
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
  const full = await loadSession({ agent: 'claude-code', file });
  // Opening on demand and expanding everything must always give the same steps.
  const open = await OpenSession.open({
    agent: 'claude-code',
    file,
    size: 1,
    mtimeMs: 1,
    idHint: full.meta.sessionId,
  });
  expect(await expandAll(open)).toEqual(full.steps);
  if (existsSync(agentWorker)) {
    // Reading the transcripts in worker threads must give exactly the same session.
    const f = {
      agent: 'claude-code' as const,
      file,
      size: 1,
      mtimeMs: 1,
      idHint: full.meta.sessionId,
    };
    const inThread = await OpenSession.open(f);
    expect(await inThread.loadAll()).toEqual({ inWorkers: 0 });
    const viaWorkers = await OpenSession.open(f);
    expect(await viaWorkers.loadAll(agentWorker)).toEqual({ inWorkers: viaWorkers.parents().size });
    expect(viaWorkers.session).toEqual(inThread.session);
    expect(viaWorkers.session.steps).toEqual(full.steps);
  }
  return full;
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

  it('does not nest a fork inside itself when its log starts with its own launch', async () => {
    const launch = [call('b1', 't1', 'Agent', { description: 'fork' }), started('b2', 't1', 'f1')];
    const s = await load([call('m1', 't0', 'Bash', { command: 'main' })], {
      f1: { records: launch, meta: { toolUseId: 't1', isFork: true, spawnDepth: 1 } },
    });
    const runs = tools(s.steps).flatMap((t) => (t.subagent ? [t.subagent] : []));
    expect(runs).toMatchObject([{ agentId: 'f1', link: 'unmatched' }]);
    expect(flat(s.steps)).toHaveLength(3);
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

describe('OpenSession', () => {
  const meta = (toolUseId: string, spawnDepth: number, parentAgentId?: string) => ({
    toolUseId,
    spawnDepth,
    ...(parentAgentId ? { parentAgentId } : {}),
  });
  const write = (agents: Agents, main: object[]) => load(main, agents);

  it('reads a subagent only when it is asked for', async () => {
    const main = [call('m1', 't1', 'Agent', { description: 'outer' }), started('m2', 't1', 'a1')];
    const full = await write(
      {
        a1: {
          records: [call('b1', 't2', 'Agent', { description: 'inner' }), started('b2', 't2', 'a2')],
          meta: meta('t1', 1),
        },
        a2: { records: [call('c1', 't3', 'Bash', { command: 'deep' })], meta: meta('t2', 2, 'a1') },
      },
      main,
    );
    const open = await OpenSession.open({
      agent: 'claude-code',
      file: full.meta.file,
      size: 1,
      mtimeMs: 1,
      idHint: 's',
    });
    const outer = tools(open.session.steps)[0]!.subagent!;
    expect(outer).toMatchObject({ agentId: 'a1', unloaded: true, steps: [] });
    const inner = tools(await open.subagentSteps('a1'))[0]!.subagent!;
    expect(inner).toMatchObject({ agentId: 'a2', unloaded: true, steps: [] });
    await expect(open.subagentSteps('nope')).rejects.toThrow('No subagent nope');
  });

  it('reads only what was added, and gives what opening it again gives', async () => {
    const file = path.join(tmp, 'growing.jsonl');
    const dir = path.join(file.replace(/\.jsonl$/, ''), 'subagents');
    const add = (f: string, rows: object[]) =>
      appendFileSync(f, rows.map((r) => JSON.stringify(r) + '\n').join(''));
    const f = { agent: 'claude-code' as const, file, size: 1, mtimeMs: 1, idHint: 's' };
    add(file, [call('m1', 't1', 'Agent', { description: 'outer' })]);
    const open = await OpenSession.open(f);
    const same = async () => {
      expect(await open.grow()).toBe(true);
      const fresh = await OpenSession.open(f);
      expect(open.session).toEqual(fresh.session);
      expect(open.parents()).toEqual(fresh.parents());
      for (const id of fresh.parents().keys()) {
        expect(await open.subagentSteps(id)).toEqual(await fresh.subagentSteps(id));
      }
    };

    // The agent starts a subagent, which runs a command.
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'agent-a1.meta.json'), JSON.stringify(meta('t1', 1)));
    add(path.join(dir, 'agent-a1.jsonl'), [call('b1', 't2', 'Bash', { command: 'ls' })]);
    add(file, [started('m2', 't1', 'a1')]);
    await same();
    const before = open.agentPrint('a1');
    expect(tools(await open.subagentSteps('a1'))[0]!.status).toBe('pending');
    // The command ends.
    add(path.join(dir, 'agent-a1.jsonl'), [result('b2', 't2')]);
    await same();
    expect(open.agentPrint('a1')).not.toBe(before);
    expect(tools(await open.subagentSteps('a1'))[0]!.status).toBe('ok');
    // A subagent without metadata yet shows up once it has some.
    add(path.join(dir, 'agent-a2.jsonl'), [call('c1', 't3', 'Bash', { command: 'pwd' })]);
    expect(await open.grow()).toBe(true);
    expect(open.parents().has('a2')).toBe(false);
    writeFileSync(path.join(dir, 'agent-a2.meta.json'), JSON.stringify(meta('t9', 1)));
    await same();
    expect(open.parents().has('a2')).toBe(true);
    // A command that never got its result, long ago: interrupted, until the result comes.
    add(file, [call('m3', 't4', 'Bash', { command: 'sleep 9' }), call('m4', 't5', 'Read', {})]);
    await same();
    expect(tools(open.session.steps).find((t) => t.toolId === 't4')!.status).toBe('interrupted');
    add(file, [result('m5', 't4')]);
    await same();
    expect(tools(open.session.steps).find((t) => t.toolId === 't4')!.status).toBe('ok');

    // A log that was rewritten, not added to, is opened again.
    writeFileSync(file, JSON.stringify(call('m1', 't1', 'Agent', {})) + '\n');
    expect(await open.grow()).toBe(false);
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
