/**
 * Performance budget: the list opens in under 2 seconds with 500 sessions.
 * FLIGHTREEL_REPORT=<file> writes the timings. FLIGHTREEL_LOCAL=1 also times real sessions.
 */
import { appendFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { agentRoots } from '../../src/node/discover';
import { SessionIndex } from '../../src/node/index-store';
import { writeSessions } from '../support/synthetic';

// Shared CI machines are slower and noisy, so the limit there is looser.
const BUDGET_MS = process.env.CI ? 4_000 : 2_000;
const tmp = mkdtempSync(path.join(os.tmpdir(), 'flightreel-perf-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const built = path.join(import.meta.dirname, '../../dist/worker.mjs');
const workers = existsSync(built) ? { workerFile: built } : {};

const report = (o: object) => {
  const out = process.env.FLIGHTREEL_REPORT;
  if (out) appendFileSync(out, JSON.stringify(o) + '\n');
};

async function time(roots: ReturnType<typeof agentRoots>, home: string) {
  const ms: Record<string, number> = {};
  const timed = async <T>(name: string, fn: () => Promise<T>) => {
    const t = performance.now();
    const r = await fn();
    ms[name] = Math.round(performance.now() - t);
    return r;
  };
  const first = new SessionIndex({ roots, home, ...workers });
  const entries = await timed('firstOpen', () => first.open());
  await timed('fullScan', () => first.refresh());
  const errors = [...first.entries.values()].filter((e) => e.state === 'error').length;
  const again = new SessionIndex({ roots, home, ...workers });
  await timed('cachedOpen', () => again.open());
  return { sessions: entries.length, errors, ...ms } as Record<string, number>;
}

describe('session list budget', () => {
  it('opens 500 sessions in under 2 s, first time and cached', { timeout: 300_000 }, async () => {
    const claude = path.join(tmp, 'claude');
    const bytes = writeSessions(claude, 500, (i) => 60 + ((i * 37) % 400));
    const none = path.join(tmp, 'none');
    const r = await time({ claude, codex: none, gemini: none }, path.join(tmp, 'home'));
    report({ what: 'synthetic', mb: Math.round(bytes / 1e6), workers: existsSync(built), ...r });
    expect(r.sessions).toBe(500);
    expect(r.errors).toBe(0);
    expect(r.firstOpen).toBeLessThan(BUDGET_MS);
    expect(r.cachedOpen).toBeLessThan(BUDGET_MS);
  });

  it.skipIf(process.env.FLIGHTREEL_LOCAL !== '1')(
    'times the real sessions on this machine',
    { timeout: 900_000 },
    async () => {
      const r = await time(agentRoots(), path.join(tmp, 'real-home'));
      report({ what: 'real', workers: existsSync(built), ...r });
      expect(r.errors).toBe(0);
      expect(r.cachedOpen).toBeLessThan(BUDGET_MS);
    },
  );
});
