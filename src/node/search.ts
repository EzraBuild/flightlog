import { existsSync } from 'node:fs';
import { createReadStream } from 'node:fs';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { tildePath } from '../core/format.js';
import type { SearchEvent, SearchHit, SearchKind } from '../core/search.js';
import { findInSteps } from '../core/search.js';
import { findPattern } from '../core/text.js';
import { sessionKey } from './api.js';
import type { SessionFile } from './discover.js';
import type { IndexEntry } from './index-store.js';
import { loadSession } from './load.js';
import { mapLimit } from './subagents.js';

const CHUNK = 2 * 1024 * 1024;
/** Logs smaller than this are searched in this thread: starting a worker takes longer. */
const SMALL = 4 * 1024 * 1024;

/**
 * Does the raw log contain the words at all? Much faster than parsing it, so only
 * logs that pass are parsed. Logs store text as JSON, so the words are looked for
 * as JSON writes them.
 */
export async function mightContain(
  file: string,
  query: string,
  signal?: AbortSignal,
): Promise<boolean> {
  const raw = JSON.stringify(query.trim()).slice(1, -1);
  // Only plain ASCII text looks the same in every encoding of a log.
  if (!/^[\x20-\x7e]*$/.test(raw)) return true;
  const pattern = findPattern(raw)!;
  const tail = raw.length;
  let carry = '';
  for await (const chunk of createReadStream(file, { highWaterMark: CHUNK })) {
    if (signal?.aborted) return false;
    // latin1 keeps one character per byte: fast, and right for ASCII words.
    const text = carry + (chunk as Buffer).toString('latin1');
    if (pattern.test(text)) return true;
    carry = text.slice(-tail);
  }
  return false;
}

export interface SearchJob {
  file: SessionFile;
  query: string;
  kind: SearchKind;
}

export interface FileHits {
  title: string;
  cwd: string | null;
  endedAt: number | null;
  hits: SearchHit[];
  more: number;
}

export type SearchReply = { id: number } & ({ found: FileHits | null } | { error: string });

/** Matches in one log, or null when there are none. Subagents are not searched. */
export async function searchFile(
  f: SessionFile,
  query: string,
  kind: SearchKind,
  signal?: AbortSignal,
): Promise<FileHits | null> {
  if (!(await mightContain(f.file, query, signal))) return null;
  const session = await loadSession({
    agent: f.agent,
    file: f.file,
    idHint: f.idHint,
    subagents: false,
  });
  const { meta } = session;
  const result = findInSteps(session.steps, findPattern(query)!, kind, meta.cwd);
  if (!result.hits.length) return null;
  return {
    title: meta.title,
    cwd: meta.cwd && tildePath(meta.cwd, os.homedir()),
    endedAt: meta.endedAt,
    ...result,
  };
}

/**
 * Workers that search one big log at a time each, started only when there is one.
 * Small logs, and all logs without a built worker file, are searched in this thread.
 */
function searcher(workerFile: string | undefined, signal?: AbortSignal) {
  const here = (job: SearchJob) => searchFile(job.file, job.query, job.kind, signal);
  if (!workerFile || !existsSync(workerFile)) return { size: 2, run: here, close: () => {} };
  const idle: Worker[] = [];
  const all: Worker[] = [];
  let next = 0;
  const inWorker = (job: SearchJob) =>
    new Promise<FileHits | null>((resolve, reject) => {
      let w = idle.pop();
      if (!w) all.push((w = new Worker(workerFile)));
      const worker = w;
      const id = next++;
      const onMessage = (m: SearchReply) => {
        if (m.id !== id) return;
        done();
        idle.push(worker);
        if ('error' in m) reject(new Error(m.error));
        else resolve(m.found);
      };
      const onExit = () => {
        done();
        reject(new Error('The search stopped.'));
      };
      const done = () => worker.off('message', onMessage).off('exit', onExit);
      worker.on('message', onMessage).on('exit', onExit);
      worker.postMessage({ id, ...job });
    });
  const run = (job: SearchJob) => (job.file.size < SMALL ? here(job) : inWorker(job));
  const close = () => {
    for (const w of all) void w.terminate();
  };
  signal?.addEventListener('abort', close);
  return { size: Math.max(1, Math.min(8, os.availableParallelism() - 1)), run, close };
}

/** Search the session logs, newest first, and report each session with matches as it is found. */
export async function search(
  entries: readonly IndexEntry[],
  query: string,
  kind: SearchKind,
  send: (event: SearchEvent) => void,
  opts: { signal?: AbortSignal; workerFile?: string } = {},
): Promise<void> {
  const { signal } = opts;
  const start = performance.now();
  const pattern = findPattern(query);
  if (!pattern) {
    send({ type: 'done', sessions: 0, hits: 0, ms: 0 });
    return;
  }
  const todo = [...entries].sort((a, b) => b.file.mtimeMs - a.file.mtimeMs);
  const workers = searcher(opts.workerFile, signal);
  let done = 0;
  let sessions = 0;
  let hits = 0;
  let reported = 0;
  try {
    await mapLimit(todo, workers.size, async (entry) => {
      if (signal?.aborted) return;
      let found: FileHits | null = null;
      // The list knows every file a session changed: no need to read the ones without it.
      const files = entry.summary?.stats.files;
      const skip = kind === 'files' && files && !Object.keys(files).some((p) => pattern.test(p));
      try {
        if (!skip) found = await workers.run({ file: entry.file, query, kind });
      } catch {
        // A log that can't be read has no results; the list already shows why.
      }
      done++;
      if (signal?.aborted) return;
      if (found) {
        sessions++;
        hits += found.hits.length + found.more;
        send({
          type: 'session',
          key: sessionKey(entry.file.file),
          agent: entry.file.agent,
          ...found,
          title: entry.meta?.title || found.title,
          endedAt: entry.meta?.endedAt ?? found.endedAt,
        });
      }
      // Not after every file: a search of hundreds of small logs would send hundreds of lines.
      if (done === todo.length || performance.now() - reported > 150) {
        reported = performance.now();
        send({ type: 'progress', done, total: todo.length });
      }
    });
  } finally {
    workers.close();
  }
  if (!signal?.aborted) {
    send({ type: 'done', sessions, hits, ms: Math.round(performance.now() - start) });
  }
}
