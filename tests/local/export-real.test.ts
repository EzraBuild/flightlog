/**
 * Local-only check: export every real session and look for the user's home folder
 * and user name in the files. Prints numbers only, never content.
 * Run with: pnpm build && FLIGHTREEL_LOCAL=1 pnpm vitest run tests/local/export-real.test.ts
 */
import { statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildExport, exportFiles } from '../../src/node/export';
import { agentRoots, discoverSessions } from '../../src/node/discover';
import { listSubagents } from '../../src/node/subagents';

/** Sessions with more subagent logs than this take minutes; they are counted, not exported. */
const MAX_SUBAGENT_BYTES = 400_000_000;

describe.skipIf(!process.env.FLIGHTREEL_LOCAL)('export of real sessions', () => {
  it('works for all and leaves no home folder or user name', { timeout: 60 * 60_000 }, async () => {
    const files = exportFiles(path.join(import.meta.dirname, '../../dist'));
    const home = os.homedir();
    const user = os.userInfo().username;
    // The home folder as it can appear in the file: plain, with / or \\, or escaped once more in JSON.
    const forms = [home, home.replaceAll('\\', '/'), JSON.stringify(home).slice(1, -1)];
    const userWord = new RegExp(`(?<![A-Za-z0-9])${user}(?![A-Za-z0-9])`, 'i');
    const sessions = await discoverSessions(agentRoots());
    const times: number[] = [];
    let failed = 0;
    let skipped = 0;
    let withHome = 0;
    let withUser = 0;
    let bytes = 0;
    let removed = 0;
    for (const f of sessions) {
      const subs = await listSubagents(f.file);
      const subBytes = subs.reduce((n, s) => n + statSync(s.file).size, 0);
      if (subBytes > MAX_SUBAGENT_BYTES) {
        skipped++;
        continue;
      }
      try {
        const { html, preview } = await buildExport(f, {}, files);
        times.push(preview.ms);
        bytes += preview.bytes;
        removed += preview.findings.reduce((n, x) => n + x.count, 0);
        if (forms.some((h) => html.toLowerCase().includes(h.toLowerCase()))) withHome++;
        // Generic names such as "user" are left alone on purpose: they would hide ordinary words.
        if (user.length >= 3 && !['user', 'admin', 'dev'].includes(user) && userWord.test(html)) {
          withUser++;
        }
      } catch {
        failed++;
      }
    }
    times.sort((a, b) => a - b);
    console.log({
      sessions: sessions.length,
      exported: times.length,
      skipped,
      failed,
      withHome,
      withUser,
      totalMB: Math.round(bytes / 1e6),
      removed,
      medianMs: times[times.length >> 1],
      slowestMs: times.slice(-5),
    });
    expect({ failed, withHome, withUser }).toEqual({ failed: 0, withHome: 0, withUser: 0 });
  });
});
