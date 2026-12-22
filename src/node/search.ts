import { createReadStream, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { tildePath } from '../core/format.js';
import type {
  SearchEvent,
  SearchHit,
  SearchKind,
  SearchText,
  SessionHits,
} from '../core/search.js';
import { findInIndex, findInSteps, mergeHits } from '../core/search.js';
import { findPattern } from '../core/text.js';
import { sessionKey } from './api.js';
import type { SessionFile } from './discover.js';
import { flightreelHome } from './home.js';
import { searchTextFile, type IndexEntry } from './index-store.js';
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
  /** `deep`: only output, inputs and diffs, for sessions whose search text has the rest. */
  kind: SearchKind | 'deep';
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
  kind: SearchKind | 'deep',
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

/** Search texts read so far, kept while they match the log they were made from. */
const texts = new Map<string, { print: string; text: SearchText | null }>();

async function searchText(home: string, entry: IndexEntry): Promise<SearchText | null> {
  const key = sessionKey(entry.file.file);
  const print = `${entry.file.size}:${entry.file.mtimeMs}`;
  const known = texts.get(key);
  if (known?.print === print) return known.text;
  let text: SearchText | null;
  try {
    text = JSON.parse(await readFile(searchTextFile(home, key), 'utf8')) as SearchText;
    // Made from an older version of the log: read the log instead.
    if (text.version !== 1 || !text.print.startsWith(print)) text = null;
  } catch {
    text = null;
  }
  texts.set(key, { print, text });
  return text;
}

export interface SearchOptions {
  signal?: AbortSignal;
  workerFile?: string;
  /** Flightreel's own folder, where the search texts are. */
  home?: string;
}

/**
 * Search every session, newest first, and report each session with matches as
 * it is found. Sessions with a search text answer from it at once. The logs are
 * read only for sessions without one and, for "Everything", for command output,
 * inputs and diffs, which the search text leaves out.
 */
export async function search(
  entries: readonly IndexEntry[],
  query: string,
  kind: SearchKind,
  send: (event: SearchEvent) => void,
  opts: SearchOptions = {},
): Promise<void> {
  const { signal } = opts;
  const start = performance.now();
  const pattern = findPattern(query);
  if (!pattern) {
    send({ type: 'done', sessions: 0, hits: 0, ms: 0 });
    return;
  }
  const todo = [...entries].sort((a, b) => b.file.mtimeMs - a.file.mtimeMs);
  const found = new Map<string, SessionHits>();
  const report = (entry: IndexEntry, hits: SessionHits) => {
    const known = found.get(hits.key);
    const merged = known ? mergeHits(known, hits) : hits;
    found.set(hits.key, merged);
    send({ type: 'session', ...merged });
  };
  const sessionOf = (
    entry: IndexEntry,
    f: Omit<FileHits, 'hits' | 'more'>,
  ): Omit<SessionHits, 'hits' | 'more'> => ({
    key: sessionKey(entry.file.file),
    agent: entry.file.agent,
    title: entry.meta?.title || f.title,
    cwd: f.cwd && tildePath(f.cwd, os.homedir()),
    endedAt: entry.meta?.endedAt ?? f.endedAt,
  });

  // 1. From the search texts: no log is read.
  const home = opts.home ?? flightreelHome();
  const unread: IndexEntry[] = [];
  for (const entry of todo) {
    if (signal?.aborted) return;
    const text = await searchText(home, entry);
    if (!text) {
      unread.push(entry);
      continue;
    }
    const result = findInIndex(text.steps, pattern, kind, text.cwd);
    if (result.hits.length) {
      report(entry, {
        ...sessionOf(entry, { title: text.title, cwd: text.cwd, endedAt: null }),
        ...result,
      });
    }
  }

  // 2. From the logs: sessions without a search text, and what it leaves out.
  const deep = kind === 'all' ? todo : unread;
  const indexed = new Set(todo.filter((e) => !unread.includes(e)));
  const workers = searcher(opts.workerFile, signal);
  let done = 0;
  let reported = 0;
  try {
    await mapLimit(deep, workers.size, async (entry) => {
      if (signal?.aborted) return;
      let hits: FileHits | null = null;
      // The list knows every file a session changed: no need to read the ones without it.
      const files = entry.summary?.stats.files;
      const skip = kind === 'files' && files && !Object.keys(files).some((p) => pattern.test(p));
      const what = indexed.has(entry) ? 'deep' : kind;
      try {
        if (!skip) hits = await workers.run({ file: entry.file, query, kind: what });
      } catch {
        // A log that can't be read has no results; the list already shows why.
      }
      done++;
      if (signal?.aborted) return;
      if (hits) {
        report(entry, { ...sessionOf(entry, hits), hits: hits.hits, more: hits.more });
      }
      // Not after every file: a search of hundreds of small logs would send hundreds of lines.
      if (done === deep.length || performance.now() - reported > 150) {
        reported = performance.now();
        send({ type: 'progress', done, total: deep.length });
      }
    });
  } finally {
    workers.close();
  }
  if (signal?.aborted) return;
  let hits = 0;
  for (const s of found.values()) hits += s.hits.length + s.more;
  send({ type: 'done', sessions: found.size, hits, ms: Math.round(performance.now() - start) });
}
