import { describe, expect, it } from 'vitest';
import { addUsage, emptyUsage, type Usage } from '../../src/core/model';
import { ClaudeParser } from '../../src/core/parse/claude';
import { costOf, plainModelId, priced } from '../../src/core/pricing';
import { computeStats, usageTotal } from '../../src/core/stats';

const M = 1_000_000;
const use = (u: Partial<Usage>): Usage => ({ ...emptyUsage(), ...u });
const cost = (model: string, u: Partial<Usage>, ts: number | null = null, fast = false) =>
  costOf(use(u), { model, ts, fast });

describe('costOf', () => {
  it('prices every kind of token', () => {
    expect(cost('claude-opus-5-5', { input: M })).toBeCloseTo(4);
    expect(cost('claude-opus-5-5', { output: M })).toBeCloseTo(20);
    expect(cost('claude-opus-5-5', { cacheRead: M })).toBeCloseTo(0.2);
    expect(cost('claude-opus-5-5', { cacheWrite5m: M })).toBeCloseTo(5);
    expect(cost('claude-opus-5-5', { cacheWrite1h: M })).toBeCloseTo(8);
    expect(cost('gpt-5.3-codex', { input: M, cacheRead: M, output: M })).toBeCloseTo(15.925);
  });

  it('knows Claude Opus 5.6 and Sonnet 5.6 (pricing page, 2026-12-24)', () => {
    expect(cost('claude-opus-5-6', { input: M, cacheWrite5m: M, cacheWrite1h: M })).toBeCloseTo(17);
    expect(cost('claude-opus-5-6', { cacheRead: M, output: M })).toBeCloseTo(20.2);
    expect(cost('claude-opus-5-6', { output: M }, null, true)).toBeCloseTo(40);
    expect(cost('claude-opus-5-6[1m]', { output: M })).toBeCloseTo(20);
    expect(cost('claude-sonnet-5-6', { input: M, cacheWrite5m: M, cacheWrite1h: M })).toBeCloseTo(
      8.5,
    );
    expect(cost('claude-sonnet-5-6', { cacheRead: M, output: M })).toBeCloseTo(10.1);
    expect(cost('claude-sonnet-5-6', { output: M }, null, true)).toBeNull();
  });

  it('does not count thinking twice: it is part of the output', () => {
    expect(cost('claude-opus-5-5', { output: M, reasoning: M })).toBeCloseTo(20);
  });

  it('charges the long-prompt price for the whole request, counting cached tokens', () => {
    const at = { input: 1_000, cacheRead: 99_000, output: 1_000 };
    expect(cost('claude-haiku-5-5', at)).toBeCloseTo((1 * 0.1 + 99 * 0.01 + 1 * 0.5) / 1_000);
    const over = { ...at, input: 1_001 };
    expect(cost('claude-haiku-5-5', over)).toBeCloseTo((1.001 * 0.5 + 99 * 0.05 + 1 * 2.5) / 1_000);
  });

  it('doubles the price in fast mode, and knows no fast price for other models', () => {
    expect(cost('claude-opus-5-5', { output: M }, null, true)).toBeCloseTo(40);
    expect(cost('claude-sonnet-5-5', { output: M }, null, true)).toBeNull();
  });

  it('uses the price of the day', () => {
    expect(cost('gemini-3.8-flash', { input: M }, Date.UTC(2026, 11, 31))).toBeCloseTo(0.75);
    expect(cost('gemini-3.8-flash', { input: M }, Date.UTC(2027, 0, 1))).toBeCloseTo(1.5);
  });

  it('never guesses the price of a model it does not know', () => {
    expect(cost('claude-opus-9', { input: M })).toBeNull();
    expect(cost('constructor', { input: M })).toBeNull();
    expect(costOf(use({ input: M }), { model: undefined, ts: null })).toBeNull();
  });
});

describe('plainModelId', () => {
  it.each([
    ['claude-haiku-4-5-20251001', 'claude-haiku-4-5'],
    ['claude-opus-5-5[1m]', 'claude-opus-5-5'],
    ['us.anthropic.claude-opus-4-6-v1:0', 'claude-opus-4-6'],
    ['anthropic.claude-sonnet-4-5-20250929-v1:0', 'claude-sonnet-4-5'],
    ['claude-sonnet-4@20250514', 'claude-sonnet-4'],
    ['anthropic/claude-opus-5-5', 'claude-opus-5-5'],
    ['claude-opus-4-0', 'claude-opus-4'],
    ['gpt-5.4-2026-03-05', 'gpt-5.4'],
    ['gpt-5.3-codex-bak', 'gpt-5.3-codex-bak'],
  ])('%s -> %s', (model, plain) => expect(plainModelId(model)).toBe(plain));
});

describe('session cost', () => {
  it('adds known costs and keeps count of tokens without a price', () => {
    const known = priced(use({ output: M }), { model: 'claude-opus-5-5', ts: null });
    const unknown = priced(use({ input: 500 }), { model: 'some-model', ts: null });
    const sum = addUsage(known, unknown);
    expect(sum.costUsd).toBeCloseTo(20);
    expect(sum.unpriced).toBe(500);
  });

  it('prices each response once, although the log repeats its usage', () => {
    const line = (uuid: string, output: number, speed: string) =>
      JSON.stringify({
        type: 'assistant',
        uuid,
        timestamp: '2026-12-01T10:00:00Z',
        message: {
          id: 'msg_1',
          model: 'claude-opus-5-5',
          content: [{ type: 'text', text: 'hi' }],
          usage: { input_tokens: 0, output_tokens: output, speed },
        },
      });
    const total = (speed: string) => {
      const p = new ClaudeParser({ file: 'x.jsonl' });
      p.push(line('a', 10, speed), 1);
      p.push(line('b', 1_000, speed), 2);
      return usageTotal(computeStats(p.finish().steps)).costUsd;
    };
    expect(total('standard')).toBeCloseTo(0.02);
    expect(total('fast')).toBeCloseTo(0.04);
  });

  it('stays right when a log names a model like a built-in property', () => {
    const p = new ClaudeParser({ file: 'x.jsonl' });
    const message = {
      id: 'msg_1',
      model: 'constructor',
      content: [{ type: 'text', text: 'hi' }],
      usage: { input_tokens: 5, output_tokens: 7 },
    };
    p.push(JSON.stringify({ type: 'assistant', uuid: 'a', message }), 1);
    const total = usageTotal(computeStats(p.finish().steps));
    expect(total).toMatchObject({ unpriced: 12, costUsd: 0 });
  });
});
