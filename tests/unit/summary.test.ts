import { describe, expect, it } from 'vitest';
import type { AgentInfo } from '../../src/core/api';
import {
  emptyUsage,
  emptyWarnings,
  type Session,
  type Step,
  type ToolStep,
  type Usage,
} from '../../src/core/model';
import { ClaudeParser } from '../../src/core/parse/claude';
import { costOf, priced } from '../../src/core/pricing';
import { emptyStats } from '../../src/core/stats';
import { costWords, headline, summarize } from '../../src/core/summary';

const usage = (part: Partial<Usage>): Usage => ({ ...emptyUsage(), ...part });

function session(steps: Step[], meta: Partial<Session['meta']> = {}): Session {
  return {
    meta: {
      id: 'claude-code:s',
      agent: 'claude-code',
      sessionId: 's',
      file: '/x.jsonl',
      cwd: '/app',
      cwds: ['/app'],
      gitBranch: null,
      title: 'T',
      titleSource: 'prompt',
      startedAt: 0,
      endedAt: 41 * 60_000,
      models: [],
      agentVersion: null,
      prLinks: [],
      ...meta,
    },
    steps,
    warnings: emptyWarnings(),
  };
}

const run = (id: string, ts: number, failed = false): ToolStep => ({
  kind: 'tool',
  id,
  ts,
  toolId: id,
  name: 'Bash',
  category: 'bash',
  title: 'pnpm test',
  input: { text: '' },
  status: failed ? 'error' : 'ok',
  changes: [],
});

describe('session summary', () => {
  const opus = priced(usage({ input: 1_000_000 }), { model: 'claude-opus-5-5', ts: 0 });
  const edit: Step = {
    ...run('e', 60_000),
    category: 'edit',
    usage: opus,
    model: 'claude-opus-5-5',
    changes: [
      { path: '/app/a.ts', op: 'modify', added: 340, removed: 90, hunks: [], source: 'patch' },
    ],
  };

  it('adds up files, lines, commands, time and cost', () => {
    const s = summarize(session([edit, run('r1', 120_000), run('r2', 180_000, true)]), {});
    expect(s).toMatchObject({
      files: 1,
      added: 340,
      removed: 90,
      commands: 2,
      commandsFailed: 1,
      errors: 1,
      activeMs: 120_000,
      wallMs: 41 * 60_000,
      missing: 0,
      recordedCostUsd: null,
    });
    expect(s.usage.costUsd).toBe(4);
    expect(headline(s)).toBe(
      'Changed 1 file (+340 −90), ran 2 commands (1 failed), 2m 00s, ~$4.00',
    );
  });

  it('counts calls that never ran apart: not commands, not errors', () => {
    const declined: ToolStep = {
      ...run('d', 200_000),
      status: 'declined',
      declinedBy: 'auto-mode',
    };
    const write: ToolStep = {
      ...run('w', 210_000),
      category: 'write',
      status: 'declined',
      declinedBy: 'person',
    };
    const s = summarize(session([run('r1', 120_000, true), declined, write]), {});
    expect(s).toMatchObject({ commands: 1, commandsFailed: 1, errors: 1, declined: 2 });
    expect(headline(s)).toBe(
      'Changed no files, ran 1 command (1 failed), 2 calls declined, 1m 30s',
    );
  });

  it('counts subagents that are not loaded with their totals from the index', () => {
    const stats = {
      ...emptyStats(),
      commands: 3,
      files: { '/app/a.ts': { added: 10, removed: 0 }, '/app/b.ts': { added: 1, removed: 1 } },
      usage: { 'claude-haiku-5-5': usage({ output: 10, costUsd: 0.5 }) },
    };
    const agents: Record<string, AgentInfo> = {
      a: { parent: null, stats },
      b: { parent: 'a', stats: null },
    };
    const s = summarize(session([edit]), agents);
    expect(s).toMatchObject({ files: 2, added: 351, removed: 91, commands: 3, missing: 1 });
    expect(s.subagents).toBe(2);
    expect(s.models.map((m) => m.model)).toEqual(['claude-opus-5-5', 'claude-haiku-5-5']);
    expect(s.usage.costUsd).toBe(4.5);
  });

  it('says when a cost is not known instead of guessing', () => {
    const unknown = priced(usage({ input: 5_000 }), { model: 'gpt-9-secret', ts: 0 });
    expect(unknown).toMatchObject({ costUsd: 0, unpriced: 5_000 });
    const step: Step = { ...run('x', 0), usage: unknown, model: 'gpt-9-secret' };
    const s = summarize(session([step]), {});
    expect(costWords(s.usage)).toBe('cost unknown');
    expect(headline(s)).toMatch(/, cost unknown$/);
    const mixed = summarize(session([step, edit]), {});
    expect(costWords(mixed.usage)).toBe('$4.00 or more');
  });

  it('keeps the cost the agent recorded itself, and copes with sessions without times', () => {
    const s = summarize(session([], { recordedCostUsd: 1.31, startedAt: null, endedAt: null }), {});
    expect(s).toMatchObject({ recordedCostUsd: 1.31, wallMs: null, files: 0 });
    expect(headline(s)).toBe('Changed no files, ran no commands');
  });

  it('counts the tokens of a response once, although the log repeats it per block', () => {
    const parser = new ClaudeParser({ file: '/x.jsonl' });
    const message = (n: number, content: object, output: number) =>
      JSON.stringify({
        type: 'assistant',
        uuid: `u${n}`,
        timestamp: `2026-12-17T10:00:0${n}Z`,
        message: {
          id: 'msg_1',
          model: 'claude-opus-5-5',
          content: [content],
          usage: { input_tokens: 100, output_tokens: output, cache_read_input_tokens: 1_000 },
        },
      });
    parser.push(message(1, { type: 'thinking', thinking: 'Hmm' }, 10), 1);
    parser.push(message(2, { type: 'text', text: 'Done' }, 40), 2);
    parser.push(message(3, { type: 'tool_use', id: 't', name: 'Bash', input: {} }, 75), 3);
    const s = summarize(parser.finish(), {});
    expect(s.usage).toMatchObject({ input: 100, cacheRead: 1_000, output: 75 });
    const expected = costOf(usage({ input: 100, cacheRead: 1_000, output: 75 }), {
      model: 'claude-opus-5-5',
      ts: 0,
    });
    expect(s.usage.costUsd).toBeCloseTo(expected!, 10);
  });

  it('prices GPT-6 prompts over 272K tokens at the long rate', () => {
    const short = costOf(usage({ input: 272_000, output: 1_000 }), { model: 'gpt-6-sol', ts: 0 });
    const long = costOf(usage({ input: 272_001, output: 1_000 }), { model: 'gpt-6-sol', ts: 0 });
    expect(short).toBeCloseTo((272_000 * 2 + 1_000 * 10) / 1e6, 10);
    expect(long).toBeCloseTo((272_001 * 4 + 1_000 * 15) / 1e6, 10);
  });
});
