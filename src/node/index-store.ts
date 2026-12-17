import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { agentRoots, discoverSessions, type AgentRoots, type SessionFile } from './discover.js';
import { scanAll } from './pool.js';
import { fingerprint, peekSession, type SessionSummary, type SummaryMeta } from './scan.js';
import { mapLimit } from './subagents.js';

/** Raise this when parsing or stats change, so old caches are rebuilt. */
export const INDEX_VERSION = 1;

interface CacheEntry {
  print: string;
  summary: SessionSummary;
}
interface CacheFile {
  version: number;
  sessions: Record<string, CacheEntry>;
}

/**
 * - ready: totals match the file on disk
 * - stale: totals are from an earlier read; a new one is under way
 * - pending: title and dates only; totals are being read
 * - error: the session could not be read
 */
export type EntryState = 'ready' | 'stale' | 'pending' | 'error';

export interface IndexEntry {
  file: SessionFile;
  state: EntryState;
  meta: SummaryMeta | null;
  summary: SessionSummary | null;
  error?: string;
}

export const flightreelHome = (env: NodeJS.ProcessEnv = process.env): string =>
  env.FLIGHTREEL_HOME || path.join(os.homedir(), '.flightreel');

export interface IndexOptions {
  roots?: AgentRoots;
  home?: string;
  /** Built worker script. Without it, scanning happens in this thread. */
  workerFile?: string;
  onChange?: (entry: IndexEntry) => void;
}

/** The session list: cached totals first, then fresh ones as they are read. */
export class SessionIndex {
  readonly entries = new Map<string, IndexEntry>();
  private readonly cacheFile: string;
  private readonly prints = new Map<string, string>();
  private cache: CacheFile = { version: INDEX_VERSION, sessions: {} };
  private saving: Promise<void> = Promise.resolve();
  /** Set when the cache could not be written. The list still works without it. */
  cacheError: string | null = null;

  constructor(private readonly opts: IndexOptions = {}) {
    this.cacheFile = path.join(opts.home ?? flightreelHome(), 'index.json');
  }

  private async loadCache(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.cacheFile, 'utf8')) as CacheFile;
      if (raw.version === INDEX_VERSION && typeof raw.sessions === 'object') this.cache = raw;
    } catch {
      // No cache yet, or a broken one: start over.
    }
  }

  /** Find sessions and list them with what is known now. Fast: reads no log in full. */
  async open(): Promise<IndexEntry[]> {
    await this.loadCache();
    const files = await discoverSessions(this.opts.roots ?? agentRoots());
    await mapLimit(files, 16, async (file) => {
      const print = await fingerprint(file);
      this.prints.set(file.file, print);
      const hit = this.cache.sessions[file.file];
      const entry: IndexEntry = { file, state: 'pending', meta: null, summary: null };
      if (hit) {
        entry.state = hit.print === print ? 'ready' : 'stale';
        entry.summary = hit.summary;
        entry.meta = hit.summary.meta;
      } else {
        try {
          entry.meta = await peekSession(file);
        } catch (err) {
          entry.state = 'error';
          entry.error = (err as Error).message;
        }
      }
      this.entries.set(file.file, entry);
    });
    return files.map((f) => this.entries.get(f.file)!);
  }

  /** Read every session whose totals are missing or out of date, newest first. */
  async refresh(): Promise<void> {
    const todo = [...this.entries.values()]
      .filter((e) => e.state === 'pending' || e.state === 'stale')
      .map((e) => e.file)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    let sinceSave = performance.now();
    const onResult: Parameters<typeof scanAll>[1] = (file, result) => {
      const entry = this.entries.get(file.file)!;
      if ('error' in result) {
        entry.state = 'error';
        entry.error = result.error;
      } else {
        entry.state = 'ready';
        entry.summary = result.summary;
        entry.meta = result.summary.meta;
        const print = this.prints.get(file.file)!;
        this.cache.sessions[file.file] = { print, summary: result.summary };
      }
      this.opts.onChange?.(entry);
      // Save now and then, so a long first scan is not lost when the user quits.
      if (performance.now() - sinceSave > 5_000) {
        sinceSave = performance.now();
        void this.save();
      }
    };
    const { workerFile } = this.opts;
    await scanAll(todo, onResult, workerFile ? { workerFile } : {});
    for (const key of Object.keys(this.cache.sessions)) {
      if (!this.entries.has(key)) delete this.cache.sessions[key];
    }
    if (todo.length) await this.save();
  }

  /** Write to a temporary file and rename it, so a crash never leaves half a cache. */
  private save(): Promise<void> {
    this.saving = this.saving.then(async () => {
      const tmp = `${this.cacheFile}.${process.pid}.tmp`;
      try {
        await mkdir(path.dirname(this.cacheFile), { recursive: true });
        await writeFile(tmp, JSON.stringify(this.cache), { mode: 0o600 });
        await rename(tmp, this.cacheFile);
        this.cacheError = null;
      } catch (err) {
        this.cacheError = (err as Error).message;
        await rm(tmp, { force: true }).catch(() => {});
      }
    });
    return this.saving;
  }
}
