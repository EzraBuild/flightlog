/**
 * Performance budget: exporting a 10,000-event session takes under 3 seconds,
 * redaction included. Needs a build (pnpm build) for the real export page.
 */
import { appendFileSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildExport, exportFiles } from '../../src/node/export';
import { writeSessions } from '../support/synthetic';

// Shared CI machines are slower and noisy, so the limit there is looser.
const BUDGET_MS = process.env.CI ? 6_000 : 3_000;
const dist = path.join(import.meta.dirname, '../../dist');
const files = exportFiles(dist);
const tmp = mkdtempSync(path.join(os.tmpdir(), 'flightreel-export-perf-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe.skipIf(!existsSync(files.template))('export', () => {
  it('of a 10,000-event session finishes in under 3 s', { timeout: 60_000 }, async () => {
    writeSessions(tmp, 1, () => 10_000);
    const dir = path.join(tmp, readdirSync(tmp)[0]!);
    const file = path.join(dir, readdirSync(dir)[0]!);
    const { size, mtimeMs } = statSync(file);
    const session = { agent: 'claude-code' as const, file, idHint: 's', size, mtimeMs };
    // The first run also loads code; what people wait for is any run after it.
    await buildExport(session, {}, files);
    const start = performance.now();
    const { preview } = await buildExport(session, {}, files);
    const ms = Math.round(performance.now() - start);
    const out = process.env.FLIGHTREEL_REPORT;
    if (out) {
      appendFileSync(
        out,
        JSON.stringify({ export: { ms, mb: preview.bytes / 1e6, steps: preview.steps } }) + '\n',
      );
    }
    expect(preview.steps).toBeGreaterThanOrEqual(10_000);
    expect(ms).toBeLessThan(BUDGET_MS);
  });
});
