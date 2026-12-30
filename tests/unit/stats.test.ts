import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Step, ToolStep } from '../../src/core/model';
import { activeTime, computeStats, lineTotals } from '../../src/core/stats';
import { loadSession } from '../../src/node/load';

const MIN = 60_000;
const at = (min: number): Step => ({
  kind: 'message',
  id: `m${min}`,
  ts: min * MIN,
  text: { text: 'x' },
});
const tool = (min: number, runMin: number, name = 'Bash'): ToolStep => ({
  kind: 'tool',
  id: `t${min}`,
  ts: min * MIN,
  toolId: `t${min}`,
  name,
  category: 'bash',
  title: '',
  input: { text: '' },
  status: 'ok',
  changes: [],
  durationMs: runMin * MIN,
});

describe('activeTime', () => {
  it('adds short gaps and leaves out idle ones', () => {
    expect(activeTime([at(0), at(2), at(60), at(61)])).toBe(3 * MIN);
  });
  it('counts a long-running command in full', () => {
    expect(activeTime([tool(0, 40), at(41)])).toBe(41 * MIN);
  });
  it('does not count parallel tools twice', () => {
    expect(activeTime([tool(0, 10), tool(1, 3), at(10)])).toBe(10 * MIN);
  });
  it('does not count time spent waiting for the user', () => {
    expect(activeTime([at(0), tool(1, 120, 'AskUserQuestion'), at(121)])).toBe(1 * MIN);
  });
  it('is zero for no steps or no timestamps', () => {
    expect(activeTime([])).toBe(0);
    expect(activeTime([{ ...at(0), ts: null }])).toBe(0);
  });
});

describe('computeStats', () => {
  it('summarizes a session with its subagents (fixture)', async () => {
    const s = await loadSession({
      agent: 'claude-code',
      file: path.join(
        import.meta.dirname,
        '../fixtures/claude/-home-dev-acme-api/11111111-2222-3333-4444-555555555555.jsonl',
      ),
    });
    const st = computeStats(s.steps);
    expect(st).toMatchObject({ commands: 2, commandsFailed: 1, toolCalls: 7 });
    expect(Object.keys(st.files)).toHaveLength(2);
    expect(lineTotals(st)).toEqual({ added: 8, removed: 1 });
    expect(Object.keys(st.usage).sort()).toEqual(['claude-haiku-5-5', 'claude-opus-5-5']);
    expect(st.declined).toBe(0);
    // The subagent's prompt came from the agent, so it is not a user prompt.
    expect(st.prompts).toBe(s.steps.filter((x) => x.kind === 'prompt').length);
  });
});
