/**
 * Local-only check: the summary of an opened session equals the totals of the
 * list, for every real session, with subagents loaded on demand. Prints numbers only.
 * Run with: FLIGHTREEL_LOCAL=1 pnpm vitest run tests/local/summary-real.test.ts
 */
import { statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { summarize } from '../../src/core/summary';
import { SessionIndex } from '../../src/node/index-store';
import { OpenSessions } from '../../src/node/sessions';
import { toRow } from '../../src/node/api';

describe.skipIf(!process.env.FLIGHTREEL_LOCAL)('summary of real sessions', () => {
  it('equals the totals of the list', { timeout: 30 * 60_000 }, async () => {
    const index = new SessionIndex({
      home: path.join(os.tmpdir(), `flightreel-sum-${Date.now()}`),
    });
    await index.open();
    await index.refresh();
    const open = new OpenSessions();
    let checked = 0;
    let live = 0;
    const off: string[] = [];
    for (const entry of index.entries.values()) {
      const row = toRow(entry);
      if (!row.totals) continue;
      // A session in use right now has grown since the list read it.
      if (statSync(entry.file.file).mtimeMs !== entry.file.mtimeMs) {
        live++;
        continue;
      }
      const { session, agents } = await open.detail(row.key, entry);
      const s = summarize(session, agents);
      const t = row.totals;
      const same =
        s.files === t.files &&
        s.added === t.added &&
        s.removed === t.removed &&
        s.commands === t.commands &&
        s.commandsFailed === t.commandsFailed &&
        s.errors === t.errors &&
        Math.abs(s.usage.costUsd - t.costUsd) < 1e-6 &&
        s.usage.unpriced === t.unpriced;
      if (!same) {
        off.push(
          JSON.stringify({
            steps: session.steps.length,
            files: [s.files, t.files],
            lines: [s.added + s.removed, t.added + t.removed],
            commands: [s.commands, t.commands],
            errors: [s.errors, t.errors],
            cost: [s.usage.costUsd.toFixed(4), t.costUsd.toFixed(4)],
          }),
        );
      }
      checked++;
    }
    console.log({ sessions: index.entries.size, checked, live, different: off.length });
    for (const o of off.slice(0, 10)) console.log(o);
    expect(off).toEqual([]);
  });
});
