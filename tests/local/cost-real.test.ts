/**
 * Compare cost estimates with the cost Claude Code recorded itself (cost-state).
 * Prints numbers only, never log content.
 * Run with: FLIGHTREEL_LOCAL=1 FLIGHTREEL_REPORT=<file> pnpm vitest run tests/local/cost-real.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { emptyUsage, type Usage } from '../../src/core/model';
import { costOf } from '../../src/core/pricing';
import { usageTotal } from '../../src/core/stats';
import { discoverSessions } from '../../src/node/discover';
import { scanSession } from '../../src/node/scan';

/** Reading the few largest sessions takes most of the time and adds nothing here. */
const MAX_BYTES = 60_000_000;

const WEB_SEARCH_USD = 0.01;

/** Price totals kind by kind, so the sum is never taken for one long prompt. */
function priceTotals(model: string, usage: Usage): number {
  const kinds = ['input', 'output', 'cacheRead', 'cacheWrite5m', 'cacheWrite1h'] as const;
  const perToken = (k: (typeof kinds)[number]) =>
    costOf({ ...emptyUsage(), [k]: 1_000 }, { model, ts: null })! / 1_000;
  return kinds.reduce((sum, k) => sum + usage[k] * perToken(k), 0);
}

interface Recorded {
  modelUsage?: Record<string, Record<string, number>>;
}

/** The last cost record of a log, with Claude Code's own token counts and cost per model. */
function recordedUsage(file: string): [string, Record<string, number>][] {
  const lines = readFileSync(file, 'utf8').split('\n');
  const last = lines.findLast((l) => l.startsWith('{"type":"cost-state"'));
  return last ? Object.entries((JSON.parse(last) as Recorded).modelUsage ?? {}) : [];
}

describe.skipIf(process.env.FLIGHTREEL_LOCAL !== '1')('cost of real sessions', () => {
  it('is close to what Claude Code recorded', { timeout: 900_000 }, async () => {
    const rows: object[] = [];
    const prices: { model: string; ours: number | null; theirs: number; comparable: boolean }[] =
      [];
    for (const [i, f] of (await discoverSessions()).entries()) {
      if (f.size > MAX_BYTES) continue;
      const s = await scanSession(f);
      const recordedModels = f.agent === 'claude-code' ? recordedUsage(f.file) : [];
      for (const [model, r] of recordedModels) {
        const usage = {
          ...emptyUsage(),
          input: r.inputTokens ?? 0,
          output: r.outputTokens ?? 0,
          cacheRead: r.cacheReadInputTokens ?? 0,
          cacheWrite5m: r.cacheCreationEphemeral5mInputTokens ?? 0,
          cacheWrite1h: r.cacheCreationEphemeral1hInputTokens ?? 0,
        };
        const known = costOf(emptyUsage(), { model, ts: null }) !== null;
        const writes = r.cacheCreationInputTokens ?? 0;
        prices.push({
          model,
          ours: known
            ? priceTotals(model, usage) + (r.webSearchRequests ?? 0) * WEB_SEARCH_USD
            : null,
          theirs: r.costUSD ?? 0,
          // Older records don't say how long cache writes live. Haiku 5.5 totals don't say
          // which prompts were long.
          comparable:
            usage.cacheWrite5m + usage.cacheWrite1h === writes && !model.includes('haiku-5-5'),
        });
      }
      const u = usageTotal(s.stats);
      const recorded = s.meta.recordedCostUsd;
      rows.push({
        i,
        agent: f.agent,
        models: s.meta.models,
        estimate: +u.costUsd.toFixed(4),
        recorded: recorded === undefined ? null : +recorded.toFixed(4),
        ratio: recorded ? +(u.costUsd / recorded).toFixed(3) : null,
        unpriced: u.unpriced,
        tokens: Object.fromEntries(
          Object.entries(s.stats.usage).map(([m, x]) => [
            m,
            [x.input, x.cacheRead, x.cacheWrite5m, x.cacheWrite1h, x.output],
          ]),
        ),
        recordedTokens: Object.fromEntries(
          recordedModels.map(([m, r]) => [
            m,
            [
              r.inputTokens,
              r.cacheReadInputTokens,
              r.cacheCreationEphemeral5mInputTokens,
              r.cacheCreationEphemeral1hInputTokens,
              r.outputTokens,
            ],
          ]),
        ),
      });
    }
    const out = process.env.FLIGHTREEL_REPORT;
    if (out) writeFileSync(out, JSON.stringify({ rows, prices }, null, 1));
    expect(rows.length).toBeGreaterThan(0);
    // Same tokens, same cost: the price table is right for every model used here.
    for (const p of prices.filter((p) => p.comparable)) {
      expect(p.ours, p.model).toBeCloseTo(p.theirs, 4);
    }
  });
});
