import { createHash } from 'node:crypto';
import os from 'node:os';
import type { LogSource, RowTotals, SessionList, SessionRow } from '../core/api.js';
import { totalTokens, type AgentKind } from '../core/model.js';
import { lineTotals, usageTotal } from '../core/stats.js';
import { rootsExist, type AgentRoots } from './discover.js';
import type { IndexEntry, SessionIndex } from './index-store.js';
import type { SessionSummary } from './scan.js';

/** Short stable id for a log file, so addresses never contain local paths. */
export const sessionKey = (file: string): string =>
  createHash('sha256').update(file).digest('hex').slice(0, 16);

function toTotals({ stats, subagents }: SessionSummary): RowTotals {
  const usage = usageTotal(stats);
  return {
    activeMs: stats.activeMs,
    tokens: totalTokens(usage),
    costUsd: usage.costUsd,
    unpriced: usage.unpriced,
    files: Object.keys(stats.files).length,
    ...lineTotals(stats),
    commands: stats.commands,
    commandsFailed: stats.commandsFailed,
    errors: stats.errors,
    subagents: Object.keys(subagents).length,
  };
}

export function toRow(e: IndexEntry): SessionRow {
  const row: SessionRow = {
    key: sessionKey(e.file.file),
    agent: e.file.agent,
    state: e.state,
    title: e.meta?.title ?? '',
    cwd: e.meta?.cwd ?? null,
    branch: e.meta?.gitBranch ?? null,
    startedAt: e.meta?.startedAt ?? null,
    endedAt: e.meta?.endedAt ?? e.file.mtimeMs,
    models: e.meta?.models ?? [],
    totals: e.summary ? toTotals(e.summary) : null,
    corruptLines: e.summary?.corruptLines ?? 0,
  };
  if (e.error) row.error = e.error;
  return row;
}

const SOURCES: [AgentKind, keyof AgentRoots][] = [
  ['claude-code', 'claude'],
  ['codex', 'codex'],
  ['gemini', 'gemini'],
];

function logSources(index: SessionIndex): LogSource[] {
  const exist = rootsExist(index.roots);
  return SOURCES.map(([agent, root]) => {
    const source: LogSource = { agent, dir: index.roots[root], found: exist[root] };
    const problem = index.problems.find((p) => p.agent === agent);
    if (problem) source.problem = problem.message;
    return source;
  });
}

export const sessionList = (index: SessionIndex): SessionList => ({
  revision: index.revision,
  sessions: [...index.entries.values()].map(toRow),
  sources: logSources(index),
  reading: index.reading,
  cacheError: index.cacheError,
  cacheDir: index.home,
  home: os.homedir(),
});

/** Looking for new sessions more often than this is not useful. */
const LOOK_EVERY_MS = 10_000;

/** Keeps the index up to date while someone is looking at it. */
export class LiveIndex {
  private lookedAt = -Infinity;

  constructor(readonly index: SessionIndex) {}

  /** The current list. Looks for changes first, at most every few seconds. */
  async list(): Promise<SessionList> {
    if (performance.now() - this.lookedAt > LOOK_EVERY_MS) {
      await this.index.open();
      this.lookedAt = performance.now();
      void this.index.refresh();
    }
    return sessionList(this.index);
  }
}
