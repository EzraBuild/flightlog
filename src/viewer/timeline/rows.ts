import type { AgentInfo } from '../../core/api';
import type { Step, ToolStep } from '../../core/model';
import type { Stats } from '../../core/stats';
import { findPattern } from '../../core/text';

/** Which steps are on screen, and in what order. No UI in here. */

export const FILTERS = {
  all: 'All',
  prompts: 'Prompts',
  edits: 'Edits',
  commands: 'Commands',
  errors: 'Errors',
} as const;
export type Filter = keyof typeof FILTERS;

/** A subagent's steps once asked for. */
export type Run = { state: 'loading' } | { state: 'error'; message: string } | LoadedRun;
export interface LoadedRun {
  state: 'ready';
  steps: Step[];
  /** Version of the transcript the steps were read from, when known. */
  print?: string;
}

export interface Row {
  step: Step;
  /** 0 for the session itself, 1 for its subagents, and so on. */
  depth: number;
  /** Position of the session's own step that it is, or that it belongs to. */
  root: number;
  /** Time since the step before it ended, when that was long enough to mention. */
  pauseMs: number;
}

/** Shorter pauses are not worth a line of their own. */
export const PAUSE_MS = 2 * 60_000;

export const runOf = (step: ToolStep, runs: ReadonlyMap<string, Run>): Run | undefined => {
  const sub = step.subagent;
  if (!sub) return undefined;
  return sub.unloaded ? runs.get(sub.agentId) : { state: 'ready', steps: sub.steps };
};

/** All steps in order, with the steps of opened subagents under the step that started them. */
export function flatten(
  steps: readonly Step[],
  openRuns: ReadonlySet<string>,
  runs: ReadonlyMap<string, Run>,
  depth = 0,
  out: Row[] = [],
  host = 0,
): Row[] {
  let end: number | null = null;
  for (const [i, step] of steps.entries()) {
    const root = depth === 0 ? i : host;
    const gap: number = step.ts !== null && end !== null ? step.ts - end : 0;
    out.push({ step, depth, root, pauseMs: gap >= PAUSE_MS ? gap : 0 });
    if (step.ts !== null) {
      const ran = step.kind === 'tool' ? (step.durationMs ?? 0) : 0;
      end = Math.max(end ?? 0, step.ts + ran);
    }
    if (step.kind !== 'tool' || !step.subagent || !openRuns.has(step.subagent.agentId)) continue;
    const run = runOf(step, runs);
    if (run?.state === 'ready') flatten(run.steps, openRuns, runs, depth + 1, out, root);
  }
  return out;
}

const isError = (s: Step): boolean =>
  (s.kind === 'tool' && s.status === 'error') || (s.kind === 'system' && s.level === 'error');

/** Does this kind of work happen inside a subagent whose steps are not on screen? */
function inside(stats: Stats | null | undefined, filter: Filter): boolean {
  if (!stats) return false;
  if (filter === 'errors') return stats.errors > 0;
  if (filter === 'commands') return stats.commands > 0;
  return filter === 'edits' && Object.keys(stats.files).length > 0;
}

export function passes(
  { step, depth }: Row,
  filter: Filter,
  agents: Record<string, AgentInfo>,
  openRuns: ReadonlySet<string>,
): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'prompts':
      // A subagent's prompt comes from the agent, not from the user.
      return step.kind === 'prompt' && depth === 0;
    case 'errors':
      if (isError(step)) return true;
      break;
    case 'commands':
      if (step.kind === 'tool' && step.category === 'bash') return true;
      break;
    case 'edits':
      if (step.kind === 'tool' && step.changes.length > 0) return true;
  }
  if (step.kind !== 'tool' || !step.subagent || openRuns.has(step.subagent.agentId)) return false;
  return inside(agents[step.subagent.agentId]?.stats, filter);
}

export function countFilters(
  rows: readonly Row[],
  agents: Record<string, AgentInfo>,
  openRuns: ReadonlySet<string>,
): Record<Filter, number> {
  const count = { all: 0, prompts: 0, edits: 0, commands: 0, errors: 0 };
  const names = Object.keys(count) as Filter[];
  for (const row of rows) {
    for (const f of names) if (passes(row, f, agents, openRuns)) count[f]++;
  }
  return count;
}

/** Everything in a step that search looks at. */
export function* textsOf(step: Step): Generator<string> {
  if (step.kind === 'unknown') {
    yield step.recordType;
    yield step.preview.text;
    return;
  }
  if (step.kind !== 'tool') {
    yield step.text.text;
    return;
  }
  yield step.name;
  yield step.title;
  yield step.input.text;
  if (step.output) yield step.output.text;
  for (const c of step.changes) {
    yield c.path;
    for (const h of c.hunks) yield* h.lines;
  }
}

export function matches(step: Step, pattern: RegExp): boolean {
  for (const text of textsOf(step)) if (pattern.test(text)) return true;
  return false;
}

export interface TimelineView {
  filter: Filter;
  query: string;
  /** Only steps that touched this file. */
  file: string | null;
}

export function visibleRows(
  rows: readonly Row[],
  view: TimelineView,
  agents: Record<string, AgentInfo>,
  openRuns: ReadonlySet<string>,
  touched: (step: Step) => readonly { path: string }[] = () => [],
): readonly Row[] {
  const { filter, file } = view;
  const pattern = findPattern(view.query);
  if (filter === 'all' && !pattern && file === null) return rows;
  return rows
    .filter(
      (r) =>
        passes(r, filter, agents, openRuns) &&
        (file === null || touched(r.step).some((t) => t.path === file)) &&
        (!pattern || matches(r.step, pattern)),
    )
    .map((r) => (r.pauseMs ? { ...r, pauseMs: 0 } : r)); // The step before it is not on screen.
}

/** The rows on screen during a replay: everything up to one step of the session. */
export function upTo(rows: readonly Row[], root: number): readonly Row[] {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (rows[mid]!.root <= root) low = mid + 1;
    else high = mid;
  }
  return low === rows.length ? rows : rows.slice(0, low);
}

/** Subagents that are closed, so search does not look at their steps. */
export const closedRuns = (rows: readonly Row[], openRuns: ReadonlySet<string>): number =>
  rows.reduce(
    (n, { step }) =>
      n + (step.kind === 'tool' && step.subagent && !openRuns.has(step.subagent.agentId) ? 1 : 0),
    0,
  );

export interface Window {
  start: number;
  end: number;
}

/** Which lines to show before "Show all": the first ones, the last ones, or around a match. */
export function previewWindow(
  lines: readonly string[],
  size: number,
  pattern: RegExp | null,
  fromEnd = false,
): Window {
  if (lines.length <= size) return { start: 0, end: lines.length };
  let start = fromEnd ? lines.length - size : 0;
  const hit = pattern ? lines.findIndex((l) => pattern.test(l)) : -1;
  if (hit !== -1 && (hit < start || hit >= start + size)) {
    start = Math.min(Math.max(0, hit - 2), lines.length - size);
  }
  return { start, end: start + size };
}
