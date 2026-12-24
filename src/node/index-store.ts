import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { EntryState } from '../core/api.js';
import {
  agentRoots,
  discoverSessions,
  type AgentRoots,
  type FolderProblem,
  type SessionFile,
} from './discover.js';
import type { IndexedStep, SearchText } from '../core/search.js';
import { sessionKey } from './api.js';
import { flightreelHome } from './home.js';
import { scanAll } from './pool.js';
import { fingerprint, peekSession, type SessionSummary, type SummaryMeta } from './scan.js';

/** Where the search text of a session is kept. */
export const searchTextFile = (home: string, key: string): string =>
  path.join(home, 'search', `${key}.json`);
import { mapLimit } from './subagents.js';

/** Raise this when parsing, stats or prices change, so old caches are rebuilt. */
export const INDEX_VERSION = 6;

interface CacheEntry {
  print: string;
  summary: SessionSummary;
}
interface CacheFile {
  version: number;
  sessions: Record<string, CacheEntry>;
}

export interface IndexEntry {
  file: SessionFile;
  state: EntryState;
  meta: SummaryMeta | null;
  summary: SessionSummary | null;
  error?: string;
}

interface Known extends IndexEntry {
  print: string;
  /** Do not read this session again before this time (performance.now()). */
  waitUntil: number;
}

/** A session in use changes all the time. Wait at least this long between reads... */
const MIN_WAIT_MS = 15_000;
/** ...and spend at most a tenth of the time on reading it. */
const WAIT_FACTOR = 10;

export { flightreelHome };

export interface IndexOptions {
  roots?: AgentRoots;
  home?: string;
  /** Built worker script. Without it, scanning happens in this thread. */
  workerFile?: string;
  onChange?: (entry: IndexEntry) => void;
}

/** The session list: cached totals first, then fresh ones as they are read. */
export class SessionIndex {
  readonly roots: AgentRoots;
  readonly home: string;
  readonly entries = new Map<string, IndexEntry>();
  /** Grows with every change, so a client can ask cheaply whether there is news. */
  revision = 0;
  /** How far the current read is, or null when nothing is being read. */
  reading: { done: number; total: number } | null = null;
  /** Folders that exist but could not be listed. */
  problems: FolderProblem[] = [];
  /** Set when the cache could not be written. The list still works without it. */
  cacheError: string | null = null;

  private readonly cacheFile: string;
  private cache: CacheFile = { version: INDEX_VERSION, sessions: {} };
  private cacheLoaded: Promise<void> | null = null;
  private saving: Promise<void> = Promise.resolve();
  private opening: Promise<IndexEntry[]> | null = null;
  private refreshing: Promise<void> | null = null;

  constructor(private readonly opts: IndexOptions = {}) {
    this.roots = opts.roots ?? agentRoots();
    this.home = opts.home ?? flightreelHome();
    this.cacheFile = path.join(this.home, 'index.json');
  }

  private async loadCache(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.cacheFile, 'utf8')) as CacheFile;
      if (raw.version === INDEX_VERSION && typeof raw.sessions === 'object') this.cache = raw;
    } catch {
      // No cache yet, or a broken one: start over.
    }
  }

  /**
   * Find sessions and list them with what is known now. Fast: reads no log in
   * full. Call it again to pick up new, changed and deleted sessions.
   */
  open(): Promise<IndexEntry[]> {
    this.opening ??= this.find().finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  private async find(): Promise<IndexEntry[]> {
    this.cacheLoaded ??= this.loadCache();
    await this.cacheLoaded;
    const problems: FolderProblem[] = [];
    const files = await discoverSessions(this.roots, (p) => problems.push(p));
    problems.sort((a, b) => (a.dir < b.dir ? -1 : 1)); // They arrive in any order.
    if (JSON.stringify(problems) !== JSON.stringify(this.problems)) this.revision++;
    this.problems = problems;

    const found = new Set(files.map((f) => f.file));
    for (const key of this.entries.keys()) {
      if (found.has(key)) continue;
      this.entries.delete(key);
      this.revision++;
    }
    await mapLimit(files, 16, (file) => this.look(file));
    return files.map((f) => this.entries.get(f.file)!);
  }

  /** List one session, or note that it changed since the last look. */
  private async look(file: SessionFile): Promise<void> {
    const print = await fingerprint(file);
    const known = this.entries.get(file.file) as Known | undefined;
    if (known?.print === print) return;
    if (known?.meta) {
      known.file = file;
      known.print = print;
      known.state = known.summary ? 'stale' : 'pending';
      delete known.error;
      this.changed(known);
      return;
    }
    const entry: Known = { file, print, state: 'pending', meta: null, summary: null, waitUntil: 0 };
    const hit = this.cache.sessions[file.file];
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
    this.revision++;
  }

  private changed(entry: IndexEntry): void {
    this.revision++;
    this.opts.onChange?.(entry);
  }

  /** Read every session whose totals are missing or out of date, newest first. */
  refresh(): Promise<void> {
    this.refreshing ??= this.readDue().finally(() => {
      this.refreshing = null;
      this.reading = null;
      this.revision++;
    });
    return this.refreshing;
  }

  private due(): Known[] {
    const now = performance.now();
    return ([...this.entries.values()] as Known[])
      .filter((e) => (e.state === 'pending' || e.state === 'stale') && e.waitUntil <= now)
      .sort((a, b) => b.file.mtimeMs - a.file.mtimeMs);
  }

  private async readDue(): Promise<void> {
    let sinceSave = performance.now();
    let dirty = false;
    // Sessions can change or appear while others are being read: look again after each round.
    for (let todo = this.due(); todo.length; todo = this.due()) {
      this.reading = { done: 0, total: todo.length };
      this.revision++;
      const prints = new Map(todo.map((e) => [e.file.file, e.print]));
      const onResult: Parameters<typeof scanAll>[1] = (file, result) => {
        this.reading!.done++;
        const entry = this.entries.get(file.file) as Known | undefined;
        if (!entry) return; // Deleted while it was being read.
        entry.waitUntil = performance.now() + Math.max(MIN_WAIT_MS, result.ms * WAIT_FACTOR);
        if ('error' in result) {
          entry.state = 'error';
          entry.error = result.error;
        } else {
          const print = prints.get(file.file)!;
          entry.state = entry.print === print ? 'ready' : 'stale';
          entry.summary = result.summary;
          entry.meta = result.summary.meta;
          this.cache.sessions[file.file] = { print, summary: result.summary };
          dirty = true;
          this.saveSearch(file.file, print, result);
        }
        this.changed(entry);
        // Save now and then, so a long first scan is not lost when the user quits.
        if (performance.now() - sinceSave > 5_000) {
          sinceSave = performance.now();
          void this.save();
        }
      };
      const { workerFile } = this.opts;
      await scanAll(
        todo.map((e) => e.file),
        onResult,
        workerFile ? { workerFile } : {},
      );
    }
    // A folder that can't be read right now says nothing about its sessions.
    if (this.problems.length === 0) {
      for (const key of Object.keys(this.cache.sessions)) {
        if (this.entries.has(key)) continue;
        delete this.cache.sessions[key];
        await rm(searchTextFile(this.home, sessionKey(key)), { force: true }).catch(() => {});
        dirty = true;
      }
    }
    if (dirty) await this.save();
  }

  /**
   * The search text of one session, in a file of its own: search reads these
   * instead of the logs. A missing or old one only makes search read the log.
   */
  private saveSearch(
    file: string,
    print: string,
    result: { summary: SessionSummary; search: IndexedStep[] },
  ): void {
    const text: SearchText = {
      version: 1,
      print,
      cwd: result.summary.meta.cwd,
      title: result.summary.meta.title,
      steps: result.search,
    };
    const target = searchTextFile(this.home, sessionKey(file));
    const temp = `${target}.${process.pid}.tmp`;
    this.saving = this.saving.then(async () => {
      try {
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(temp, JSON.stringify(text), { mode: 0o600 });
        await rename(temp, target);
      } catch {
        await rm(temp, { force: true }).catch(() => {});
      }
    });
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
