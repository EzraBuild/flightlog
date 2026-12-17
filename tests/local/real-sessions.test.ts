/**
 * Local-only check: parse every real session on this machine.
 * Run with: FLIGHTREEL_LOCAL=1 pnpm vitest run tests/local
 * Prints counts only (never session content). Skipped in CI.
 */
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Step } from '../../src/core/model';
import { discoverSessions } from '../../src/node/discover';
import { loadSession } from '../../src/node/load';

const enabled = process.env.FLIGHTREEL_LOCAL === '1';

function countSteps(steps: Step[]): number {
  let n = 0;
  for (const s of steps) {
    n++;
    if (s.kind === 'tool' && s.subagent) n += countSteps(s.subagent.steps);
  }
  return n;
}

describe.skipIf(!enabled)('real local sessions', () => {
  it('parses every session without throwing', { timeout: 30 * 60_000 }, async () => {
    const files = await discoverSessions();
    const failures: string[] = [];
    const unknownTypes: Record<string, number> = {};
    const totals = { sessions: 0, steps: 0, corrupt: 0, unknown: 0, orphans: 0, untitled: 0 };
    const byAgent: Record<string, number> = {};
    let slowest = { ms: 0, mb: 0 };
    const t0 = performance.now();
    for (const f of files) {
      const t = performance.now();
      try {
        const s = await loadSession({ agent: f.agent, file: f.file, idHint: f.idHint });
        totals.sessions++;
        byAgent[f.agent] = (byAgent[f.agent] ?? 0) + 1;
        totals.steps += countSteps(s.steps);
        totals.corrupt += s.warnings.corruptLines;
        totals.unknown += s.warnings.unknownRecords;
        totals.orphans += s.warnings.orphanResults;
        if (s.meta.titleSource === 'none') totals.untitled++;
        for (const step of s.steps) {
          if (step.kind === 'unknown')
            unknownTypes[step.recordType] = (unknownTypes[step.recordType] ?? 0) + 1;
        }
      } catch (err) {
        failures.push(`${f.agent} ${f.idHint}: ${(err as Error).message}`);
      }
      const ms = performance.now() - t;
      if (ms > slowest.ms) slowest = { ms: Math.round(ms), mb: Math.round(f.size / 1e6) };
    }
    const report = {
      files: files.length,
      byAgent,
      ...totals,
      unknownTypes,
      totalSeconds: Math.round((performance.now() - t0) / 100) / 10,
      slowest,
      heapMB: Math.round(process.memoryUsage().heapUsed / 1e6),
    };
    const out = process.env.FLIGHTREEL_REPORT;
    if (out) writeFileSync(out, JSON.stringify(report, null, 2));
    else console.log(JSON.stringify(report, null, 2));
    expect(failures).toEqual([]);
  });
});
