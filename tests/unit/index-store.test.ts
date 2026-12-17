import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { discoverSessions } from '../../src/node/discover';
import { SessionIndex, type IndexEntry } from '../../src/node/index-store';
import { scanAll, type ScanResult } from '../../src/node/pool';
import { syntheticRecords, toJsonl, writeSessions } from '../support/synthetic';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'flightreel-index-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
let home: string;
let claude: string;
const roots = () => ({ claude, codex: path.join(tmp, 'none'), gemini: path.join(tmp, 'none') });
const make = (onChange?: (e: IndexEntry) => void) =>
  new SessionIndex({ roots: roots(), home, ...(onChange ? { onChange } : {}) });
const states = (entries: Iterable<IndexEntry>) => [...entries].map((e) => e.state);

beforeEach(() => {
  home = path.join(tmp, `home-${++n}`);
  claude = path.join(tmp, `claude-${n}`);
  writeSessions(claude, 3, () => 120);
});

describe('SessionIndex', () => {
  it('lists titles and dates before any log is read in full, then fills in totals', async () => {
    const changed: string[] = [];
    const index = make((e) => changed.push(e.state));
    const first = await index.open();
    expect(states(first)).toEqual(['pending', 'pending', 'pending']);
    expect(first.every((e) => e.meta?.title.startsWith('Task 1:'))).toBe(true);
    const quick = first.map((e) => [e.meta!.title, e.meta!.startedAt, e.meta!.endedAt]);
    await index.refresh();
    // The quick look and the full read agree on title, start and end.
    expect(first.map((e) => [e.meta!.title, e.meta!.startedAt, e.meta!.endedAt])).toEqual(quick);
    expect(changed).toEqual(['ready', 'ready', 'ready']);
    expect(first[0]!.summary!.stats).toMatchObject({ prompts: 3, commandsFailed: 1 });
  });

  it('uses the cache when nothing changed and re-reads only what did', async () => {
    const a = make();
    await a.open();
    await a.refresh();
    const before = a.entries.values().next().value!;

    const b = make();
    expect(states(await b.open())).toEqual(['ready', 'ready', 'ready']);

    appendFileSync(before.file.file, toJsonl(syntheticRecords(900, 10)));
    const reread: string[] = [];
    const c = make((e) => reread.push(e.file.file));
    const entries = await c.open();
    expect(states(entries).sort()).toEqual(['ready', 'ready', 'stale']);
    // The old totals stay visible while the new ones are read.
    expect(entries.find((e) => e.state === 'stale')!.summary).not.toBeNull();
    await c.refresh();
    expect(reread).toEqual([before.file.file]);
    expect(c.entries.get(before.file.file)!.summary!.stats.steps).toBeGreaterThan(
      before.summary!.stats.steps,
    );
  });

  it('forgets sessions that were deleted', async () => {
    const a = make();
    const [first, second] = await a.open();
    await a.refresh();
    rmSync(first!.file.file);
    appendFileSync(second!.file.file, '\n');
    const b = make();
    expect(await b.open()).toHaveLength(2);
    await b.refresh();
    const cache = JSON.parse(readFileSync(path.join(home, 'index.json'), 'utf8'));
    expect(Object.keys(cache.sessions)).toHaveLength(2);
  });

  it('rebuilds when the cache is broken or from another version', async () => {
    const a = make();
    await a.open();
    await a.refresh();
    const file = path.join(home, 'index.json');
    for (const bad of ['{"version":1,"sess', '{"version":0,"sessions":{}}', 'null']) {
      writeFileSync(file, bad);
      expect(states(await make().open())).toEqual(['pending', 'pending', 'pending']);
    }
  });

  it('picks up new, changed and deleted sessions while it runs', async () => {
    const index = make();
    const [first, second] = await index.open();
    await index.refresh();
    const before = index.revision;
    await index.open();
    expect(index.revision).toBe(before); // Nothing happened, nothing to send.

    rmSync(first!.file.file);
    appendFileSync(second!.file.file, toJsonl(syntheticRecords(901, 10)));
    writeSessions(path.join(claude), 4, (i) => (i === 3 ? 20 : 120)); // Writes 0 to 2 again.
    rmSync(first!.file.file);
    await index.open();
    expect(index.entries.has(first!.file.file)).toBe(false);
    expect(index.entries.size).toBe(3);
    expect(index.revision).toBeGreaterThan(before);
  });

  it('does not read a session in use again and again', async () => {
    const read: string[] = [];
    const index = make((e) => e.state === 'ready' && read.push(e.file.file));
    const [first] = await index.open();
    await index.refresh();
    expect(read).toHaveLength(3);
    appendFileSync(first!.file.file, toJsonl(syntheticRecords(902, 10)));
    await index.open();
    await index.refresh();
    // Its old totals stay, marked stale, until it is due again.
    expect(read).toHaveLength(3);
    expect(index.entries.get(first!.file.file)).toMatchObject({ state: 'stale' });
    expect(index.entries.get(first!.file.file)!.summary).not.toBeNull();
  });

  it('still works when the cache cannot be written', async () => {
    writeFileSync(home, 'a file where the folder should be');
    const index = make();
    await index.open();
    await index.refresh();
    expect(states(index.entries.values())).toEqual(['ready', 'ready', 'ready']);
    expect(index.cacheError).not.toBeNull();
  });
});

describe('scanAll with workers', () => {
  it('sends many sessions through the same worker', async () => {
    const workerFile = path.join(tmp, 'echo.mjs');
    writeFileSync(
      workerFile,
      `import { parentPort, threadId } from 'node:worker_threads';
       parentPort.on('message', ({ id }) => parentPort.postMessage({ id, result: { summary: { id, threadId } } }));`,
    );
    const files = await discoverSessions(roots());
    const seen: { summary: { id: number; threadId: number } }[] = [];
    await scanAll(files, (_, r) => seen.push(r as never), { workerFile, size: 1 });
    expect(seen.map((r) => r.summary.id)).toEqual([0, 1, 2]);
    expect(new Set(seen.map((r) => r.summary.threadId)).size).toBe(1);
  });

  it('fails only the session whose worker crashes, and carries on', async () => {
    const workerFile = path.join(tmp, 'crashy.mjs');
    writeFileSync(
      workerFile,
      `import { parentPort } from 'node:worker_threads';
       parentPort.on('message', ({ id }) => {
         if (id === 1) process.exit(3);
         parentPort.postMessage({ id, result: { summary: { id } } });
       });`,
    );
    const files = await discoverSessions(roots());
    const results: ScanResult[] = [];
    await scanAll(files, (_, r) => results.push(r), { workerFile, size: 1 });
    expect(results).toEqual([
      { summary: { id: 0 } },
      { error: 'Reader stopped (exit code 3)', ms: 0 },
      { summary: { id: 2 } },
    ]);
  });
});
