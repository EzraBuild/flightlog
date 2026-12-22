/**
 * Local-only check: how long search takes on this machine's real sessions.
 * Prints numbers only. Run with: FLIGHTREEL_LOCAL=1 pnpm vitest run tests/local/search-real.test.ts
 */
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SearchEvent, SearchKind } from '../../src/core/search';
import { SessionIndex } from '../../src/node/index-store';
import { search } from '../../src/node/search';

describe.skipIf(!process.env.FLIGHTREEL_LOCAL)('search of real sessions', () => {
  it('reports timings', { timeout: 10 * 60_000 }, async () => {
    const index = new SessionIndex({
      home: path.join(os.tmpdir(), `flightreel-search-${Date.now()}`),
    });
    await index.open();
    await index.refresh();
    const entries = [...index.entries.values()];
    const run = async (query: string, kind: SearchKind) => {
      const start = performance.now();
      let first: number | null = null;
      let done: Extract<SearchEvent, { type: 'done' }> | null = null;
      await search(
        entries,
        query,
        kind,
        (e) => {
          if (e.type === 'session' && first === null) first = Math.round(performance.now() - start);
          if (e.type === 'done') done = e;
        },
        {
          workerFile: path.join(import.meta.dirname, '../../dist/search-worker.mjs'),
          home: index.home,
        },
      );
      return { query: query.length, kind, firstMs: first, ...done! };
    };
    const results = [
      await run('package.json', 'files'),
      await run('README.md', 'files'),
      await run('git status', 'commands'),
      await run('error', 'all'),
      await run('zz-not-in-any-log-zz', 'all'),
    ];
    for (const r of results) console.log(JSON.stringify(r));
    expect(results.every((r) => r.ms >= 0)).toBe(true);
  });
});
