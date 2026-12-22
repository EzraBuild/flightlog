import { existsSync } from 'node:fs';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import type { SessionFile } from './discover.js';
import type { IndexedStep } from '../core/search.js';
import { scanForIndex, type SessionSummary } from './scan.js';
import { mapLimit } from './subagents.js';

/** `ms` is how long the read took. */
export type ScanResult = (
  { summary: SessionSummary; search: IndexedStep[] } | { error: string }
) & { ms: number };
export interface ScanReply {
  id: number;
  result: ScanResult;
}

/** One core stays free for the server and the browser. */
const defaultSize = () => Math.max(1, Math.min(8, os.availableParallelism() - 1));

export async function scanOne(f: SessionFile): Promise<ScanResult> {
  const start = performance.now();
  const ms = () => performance.now() - start;
  try {
    return { ...(await scanForIndex(f)), ms: ms() };
  } catch (err) {
    return { error: (err as Error).message, ms: ms() };
  }
}

/**
 * Scan sessions in worker threads, in order, reporting each as it finishes.
 * Without a built worker file (tests, dev) it scans in this thread instead.
 * A crashed worker fails only the session it was reading.
 */
export async function scanAll(
  files: SessionFile[],
  onResult: (file: SessionFile, result: ScanResult) => void,
  opts: { workerFile?: string; size?: number } = {},
): Promise<void> {
  const { workerFile } = opts;
  if (!workerFile || !existsSync(workerFile)) {
    await mapLimit(files, 1, async (f) => onResult(f, await scanOne(f)));
    return;
  }
  let next = 0;
  const run = async () => {
    let worker: Worker | null = null;
    while (next < files.length) {
      const id = next++;
      const file = files[id]!;
      worker ??= new Worker(workerFile);
      const w: Worker = worker;
      const result = await new Promise<ScanResult>((resolve) => {
        // Remove only our own listeners: removeAllListeners() would also drop the
        // ones Node uses to deliver messages, and the next reply would never arrive.
        const onMessage = (m: ScanReply) => done(m.result, false);
        const onError = (err: Error) => done({ error: err.message, ms: 0 }, true);
        const onExit = (code: number) =>
          done({ error: `Reader stopped (exit code ${code})`, ms: 0 }, true);
        const done = (r: ScanResult, dead: boolean) => {
          w.off('message', onMessage).off('error', onError).off('exit', onExit);
          if (dead) worker = null;
          resolve(r);
        };
        w.on('message', onMessage).on('error', onError).on('exit', onExit);
        w.postMessage({ id, file });
      });
      onResult(file, result);
    }
    await worker?.terminate();
  };
  await Promise.all(
    Array.from({ length: Math.min(opts.size ?? defaultSize(), files.length) }, run),
  );
}
