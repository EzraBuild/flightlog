/**
 * Local-only: a real session that grows, read in parts, must equal a fresh read;
 * and what one update of the largest sessions costs. Prints numbers only.
 * Each log is copied to a temporary folder in parts (subagents are linked, not copied).
 * Run with: FLIGHTREEL_LOCAL=1 pnpm vitest run tests/local/live-real.test.ts
 */
import { createHash } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { open as openFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Session } from '../../src/core/model';
import { discoverSessions } from '../../src/node/discover';
import { OpenSession } from '../../src/node/open';

function digest(s: Session): string {
  const h = createHash('sha1');
  h.update(JSON.stringify(s.meta));
  h.update(JSON.stringify(s.warnings));
  for (const step of s.steps) h.update(JSON.stringify(step));
  return h.digest('hex');
}

/** Append bytes [start, end) of one file to another. */
async function copyRange(from: string, to: string, start: number, end: number): Promise<void> {
  const src = await openFile(from, 'r');
  const dst = await openFile(to, 'a');
  try {
    const buf = Buffer.alloc(8 << 20);
    for (let at = start; at < end;) {
      const { bytesRead } = await src.read(buf, 0, Math.min(buf.length, end - at), at);
      if (bytesRead === 0) break;
      await dst.write(buf, 0, bytesRead);
      at += bytesRead;
    }
  } finally {
    await src.close();
    await dst.close();
  }
}

describe.skipIf(process.env.FLIGHTREEL_LOCAL !== '1')('real sessions that grow', () => {
  it(
    'give what a fresh read gives, and cost little per update',
    { timeout: 60 * 60_000 },
    async () => {
      const tmp = mkdtempSync(path.join(os.tmpdir(), 'flightreel-live-real-'));
      try {
        const files = (await discoverSessions()).filter((f) => f.agent !== 'gemini');
        let different = 0;
        let staleJson = 0;
        let wholeAgain = 0;
        const costs: object[] = [];
        for (const [i, f] of files.entries()) {
          const { size } = await stat(f.file);
          const dir = path.join(tmp, String(i));
          mkdirSync(dir);
          const copy = path.join(dir, path.basename(f.file));
          const subs = path.join(f.file.replace(/\.jsonl$/, ''), 'subagents');
          if (existsSync(subs)) {
            const to = path.join(copy.replace(/\.jsonl$/, ''), 'subagents');
            mkdirSync(to, { recursive: true });
            for (const name of readdirSync(subs)) {
              if (!/^agent-.+\.(jsonl|meta\.json)$/.test(name)) continue;
              linkSync(path.join(subs, name), path.join(to, name));
            }
          }
          const copied = { ...f, file: copy };
          // Half, then all but the last 50 kB (cut anywhere, even inside a line), then the rest.
          const half = Math.floor(size / 2);
          const most = Math.max(half, size - 50_000);
          await copyRange(f.file, copy, 0, half);
          const open = await OpenSession.open(copied);
          // The JSON kept per step must always equal a fresh one.
          const freshJson = () => open.session.steps.map((s) => JSON.stringify(s));
          const check = (kept: string[]) => {
            const now = freshJson();
            if (kept.length !== now.length || kept.some((j, k) => j !== now[k])) staleJson++;
          };
          check(open.stepJson());
          await copyRange(f.file, copy, half, most);
          if (!(await open.grow())) wholeAgain++;
          const before = open.stepJson();
          check(before);
          await copyRange(f.file, copy, most, size);
          // One update: read what was added, and the JSON to compare with the page's version.
          const t = performance.now();
          if (!(await open.grow())) wholeAgain++;
          const after = open.stepJson();
          const updateMs = performance.now() - t;
          check(after);
          const t2 = performance.now();
          freshJson();
          const allJsonMs = performance.now() - t2;
          let from = 0;
          while (from < Math.min(before.length, after.length) && before[from] === after[from])
            from++;
          const sent = after.slice(from).reduce((n, s) => n + s.length, 0);
          const all = after.reduce((n, s) => n + s.length, 0);
          costs.push({
            mb: size / 1e6,
            steps: after.length,
            updateMs,
            allJsonMs,
            sentKb: sent / 1e3,
            allMb: all / 1e6,
          });
          const fresh = await OpenSession.open(copied);
          if (digest(open.session) !== digest(fresh.session)) different++;
          rmSync(dir, { recursive: true, force: true });
        }
        const largest = (costs as { mb: number }[])
          .sort((a, b) => b.mb - a.mb)
          .slice(0, 5)
          .map((c) =>
            JSON.parse(
              JSON.stringify(c, (_k, v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v)),
            ),
          );
        console.log(
          JSON.stringify({ sessions: files.length, different, wholeAgain, staleJson, largest }),
        );
        expect(different).toBe(0);
        expect(staleJson).toBe(0);
        expect(wholeAgain).toBe(0);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    },
  );
});
