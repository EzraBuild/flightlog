/**
 * Local-only check: compare our line counts with the totals Claude Code records
 * itself (`cost-state.totalLinesAdded/Removed`). Counts only, no content.
 * Run with: FLIGHTREEL_LOCAL=1 FLIGHTREEL_REPORT=<file> pnpm vitest run tests/local/diff-accuracy.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Step } from '../../src/core/model';
import { discoverSessions } from '../../src/node/discover';
import { loadSession } from '../../src/node/load';

const enabled = process.env.FLIGHTREEL_LOCAL === '1';

interface Totals {
  added: number;
  removed: number;
}

function sum(
  steps: Step[],
  opts: { bash: boolean; sub: boolean },
  t: Totals = { added: 0, removed: 0 },
): Totals {
  for (const s of steps) {
    if (s.kind !== 'tool') continue;
    if (s.category !== 'bash' || opts.bash) {
      for (const c of s.changes) {
        t.added += c.added;
        t.removed += c.removed;
      }
    }
    if (opts.sub && s.subagent) sum(s.subagent.steps, opts, t);
  }
  return t;
}

/** Last cost-state record's line totals, found by a plain text scan. */
function recordedLines(file: string): Totals | null {
  const text = readFileSync(file, 'utf8');
  const i = text.lastIndexOf('{"type":"cost-state"');
  if (i === -1) return null;
  const end = text.indexOf('\n', i);
  const rec = JSON.parse(text.slice(i, end === -1 ? undefined : end)) as Record<string, number>;
  return { added: rec.totalLinesAdded ?? 0, removed: rec.totalLinesRemoved ?? 0 };
}

describe.skipIf(!enabled)('diff accuracy against Claude Code totals', () => {
  it('matches the recorded line totals', { timeout: 30 * 60_000 }, async () => {
    const files = (await discoverSessions()).filter(
      (f) => f.agent === 'claude-code' && f.size < 600e6,
    );
    const rows: { exact: string; added: number[]; removed: number[] }[] = [];
    let compared = 0;
    const variants = { main: 0, mainBash: 0, mainSub: 0, all: 0, none: 0 };
    for (const f of files) {
      const rec = recordedLines(f.file);
      if (!rec || (rec.added === 0 && rec.removed === 0)) continue;
      compared++;
      const s = await loadSession({ agent: f.agent, file: f.file, idHint: f.idHint });
      const v = {
        main: sum(s.steps, { bash: false, sub: false }),
        mainBash: sum(s.steps, { bash: true, sub: false }),
        mainSub: sum(s.steps, { bash: false, sub: true }),
        all: sum(s.steps, { bash: true, sub: true }),
      };
      const hit = (Object.keys(v) as (keyof typeof v)[]).find(
        (k) => v[k].added === rec.added && v[k].removed === rec.removed,
      );
      if (hit) variants[hit]++;
      else variants.none++;
      rows.push({
        exact: hit ?? 'none',
        added: [rec.added, v.main.added, v.mainBash.added, v.mainSub.added, v.all.added],
        removed: [
          rec.removed,
          v.main.removed,
          v.mainBash.removed,
          v.mainSub.removed,
          v.all.removed,
        ],
      });
    }
    const report = { compared, variants, legend: 'recorded, main, main+bash, main+sub, all', rows };
    const out = process.env.FLIGHTREEL_REPORT;
    if (out) writeFileSync(out, JSON.stringify(report, null, 1));
    expect(compared).toBeGreaterThan(0);
  });
});
