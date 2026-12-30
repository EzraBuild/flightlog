import { addUsage, emptyUsage, type Step, type ToolStep, type Usage } from './model.js';

/** Totals for a list of steps. Stats of several transcripts can be merged. */
export interface Stats {
  steps: number;
  prompts: number;
  toolCalls: number;
  commands: number;
  commandsFailed: number;
  /** Failed tool calls plus error events. */
  errors: number;
  /** Tool calls that never ran: declined, blocked or denied. Not errors, not commands. */
  declined: number;
  /** Lines added and removed per changed file, by normalized path. */
  files: Record<string, { added: number; removed: number }>;
  /** Usage per model id ("unknown" when the log does not say). */
  usage: Record<string, Usage>;
  /** Time the agent was working, without idle gaps. */
  activeMs: number;
}

export const emptyStats = (): Stats => ({
  steps: 0,
  prompts: 0,
  toolCalls: 0,
  commands: 0,
  commandsFailed: 0,
  errors: 0,
  declined: 0,
  // No prototype: keys come from logs, and one could be called `constructor`.
  files: Object.create(null) as Stats['files'],
  usage: Object.create(null) as Stats['usage'],
  activeMs: 0,
});

/** A pause longer than this between two events counts as idle, not as work. */
export const IDLE_GAP_MS = 5 * 60_000;

/** Tools that wait for a person: their duration is not agent work. */
const WAITS_FOR_USER = new Set(['AskUserQuestion', 'ExitPlanMode']);

const runTime = (s: Step): number =>
  s.kind === 'tool' && !WAITS_FOR_USER.has(s.name) ? (s.durationMs ?? 0) : 0;

/**
 * Working time: tool run times plus gaps of at most IDLE_GAP_MS between events.
 * A 40-minute build counts in full; a lunch break does not.
 */
export function activeTime(steps: Step[]): number {
  let total = 0;
  let end: number | null = null;
  for (const s of steps) {
    if (s.ts === null) continue;
    const stop = s.ts + runTime(s);
    if (end === null) total += stop - s.ts;
    else if (stop > end) {
      const gap = Math.max(0, s.ts - end);
      total += stop - Math.max(s.ts, end) + (gap <= IDLE_GAP_MS ? gap : 0);
    }
    end = Math.max(end ?? stop, stop);
  }
  return total;
}

function addTool(stats: Stats, step: ToolStep): void {
  stats.toolCalls++;
  if (step.status === 'error') stats.errors++;
  if (step.status === 'declined') stats.declined++;
  else if (step.category === 'bash') {
    stats.commands++;
    if (step.status === 'error') stats.commandsFailed++;
  }
  for (const c of step.changes) {
    const f = (stats.files[c.path] ??= { added: 0, removed: 0 });
    f.added += c.added;
    f.removed += c.removed;
  }
}

/** Totals of one transcript. Subagents attached to steps are included. */
export function computeStats(steps: Step[]): Stats {
  const stats = emptyStats();
  for (const s of steps) {
    stats.steps++;
    if (s.usage) {
      const model = s.model ?? 'unknown';
      const prev = stats.usage[model];
      stats.usage[model] = prev ? addUsage(prev, s.usage) : s.usage;
    }
    if (s.kind === 'prompt') stats.prompts++;
    else if (s.kind === 'system' && s.level === 'error') stats.errors++;
    else if (s.kind === 'tool') {
      addTool(stats, s);
      if (s.subagent?.steps.length) mergeSubagent(stats, computeStats(s.subagent.steps));
    }
  }
  stats.activeMs = activeTime(steps);
  return stats;
}

/**
 * Add a subagent's totals to its session. Its prompts come from the agent, not
 * the user, and it runs inside the session's own time, so those don't add up.
 */
export function mergeSubagent(into: Stats, sub: Stats): void {
  into.steps += sub.steps;
  into.toolCalls += sub.toolCalls;
  into.commands += sub.commands;
  into.commandsFailed += sub.commandsFailed;
  into.errors += sub.errors;
  into.declined += sub.declined;
  for (const [path, c] of Object.entries(sub.files)) {
    const f = (into.files[path] ??= { added: 0, removed: 0 });
    f.added += c.added;
    f.removed += c.removed;
  }
  for (const [model, u] of Object.entries(sub.usage)) {
    const prev = into.usage[model];
    into.usage[model] = prev ? addUsage(prev, u) : u;
  }
}

/** Usage of all models together. */
export const usageTotal = (stats: Stats): Usage =>
  Object.values(stats.usage).reduce(addUsage, emptyUsage());

export function lineTotals(stats: Stats): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const f of Object.values(stats.files)) {
    added += f.added;
    removed += f.removed;
  }
  return { added, removed };
}
