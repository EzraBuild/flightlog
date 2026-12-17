/**
 * Local-only: opening on demand and then expanding everything must equal a full load.
 * Run with: FLIGHTREEL_LOCAL=1 FLIGHTREEL_REPORT=<file> pnpm vitest run tests/local/open-real.test.ts
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Step } from '../../src/core/model';
import { discoverSessions, type SessionFile } from '../../src/node/discover';
import { loadSession } from '../../src/node/load';
import { OpenSession } from '../../src/node/open';
import { expandAll } from '../support/expand';

/** Hash step by step: the largest session is too big for one JSON string. */
function digest(steps: Step[], h = createHash('sha1')): ReturnType<typeof createHash> {
  for (const s of steps) {
    if (s.kind === 'tool' && s.subagent) {
      const { steps: sub, ...run } = s.subagent;
      h.update(JSON.stringify({ ...s, subagent: run }));
      digest(sub, h);
    } else h.update(JSON.stringify(s));
  }
  return h;
}

async function fullDigest(f: SessionFile): Promise<string> {
  const s = await loadSession({ agent: f.agent, file: f.file, idHint: f.idHint });
  return digest(s.steps).digest('hex');
}

describe.skipIf(process.env.FLIGHTREEL_LOCAL !== '1')('opening real sessions', () => {
  it('gives the same steps as a full load', { timeout: 30 * 60_000 }, async () => {
    const different: string[] = [];
    const times: number[][] = [];
    for (const f of await discoverSessions()) {
      // One after the other: two copies of the largest session do not fit in memory.
      const t = performance.now();
      const expected = await fullDigest(f);
      const fullMs = Math.round(performance.now() - t);
      const t2 = performance.now();
      const open = await OpenSession.open(f);
      const openMs = Math.round(performance.now() - t2);
      times.push([openMs, fullMs, Math.round(f.size / 1e6)]);
      const actual = digest(await expandAll(open)).digest('hex');
      if (actual !== expected) different.push(f.idHint);
    }
    const slowest = times.sort((a, b) => b[1]! - a[1]!).slice(0, 6);
    const maxOpenMs = Math.max(...times.map((x) => x[0]!));
    const out = process.env.FLIGHTREEL_REPORT;
    const report = { sessions: times.length, different, maxOpenMs, 'open,full,mainMB': slowest };
    if (out) writeFileSync(out, JSON.stringify(report));
    expect(different).toEqual([]);
  });
});
