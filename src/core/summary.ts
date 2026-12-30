import type { AgentInfo } from './api.js';
import { formatCount, formatDuration, formatUsd } from './format.js';
import { emptyUsage, totalTokens, type Session, type Usage } from './model.js';
import { computeStats, lineTotals, mergeSubagent, usageTotal } from './stats.js';

/** What a session did, in numbers. No UI in here. */
export interface Summary {
  files: number;
  added: number;
  removed: number;
  commands: number;
  commandsFailed: number;
  /** Failed tool calls plus error events. */
  errors: number;
  /** Tool calls that never ran: declined, blocked or denied. */
  declined: number;
  prompts: number;
  steps: number;
  subagents: number;
  /** Time the agent was working, without idle gaps. */
  activeMs: number;
  /** From the first event to the last one, or null when the log has no times. */
  wallMs: number | null;
  usage: Usage;
  /** Usage per model, most expensive first. */
  models: { model: string; usage: Usage }[];
  /** Cost the agent itself wrote into the log, when it did. */
  recordedCostUsd: number | null;
  /** Subagents whose totals are not known yet, so the numbers can still grow. */
  missing: number;
}

/**
 * Totals of a session and all its subagents. Subagents that are not loaded count
 * with the totals the index read before; loaded ones count with their steps.
 */
export function summarize(session: Session, agents: Record<string, AgentInfo>): Summary {
  const stats = computeStats(session.steps);
  let missing = 0;
  for (const info of Object.values(agents)) {
    if (info.stats) mergeSubagent(stats, info.stats);
    else missing++;
  }
  const { startedAt, endedAt, recordedCostUsd } = session.meta;
  const models = Object.entries(stats.usage)
    .map(([model, usage]) => ({ model, usage }))
    .sort(
      (a, b) => b.usage.costUsd - a.usage.costUsd || totalTokens(b.usage) - totalTokens(a.usage),
    );
  return {
    files: Object.keys(stats.files).length,
    ...lineTotals(stats),
    commands: stats.commands,
    commandsFailed: stats.commandsFailed,
    errors: stats.errors,
    declined: stats.declined,
    prompts: stats.prompts,
    steps: stats.steps,
    subagents: countSubagents(session, agents),
    activeMs: stats.activeMs,
    wallMs: startedAt !== null && endedAt !== null ? Math.max(0, endedAt - startedAt) : null,
    usage: models.length ? usageTotal(stats) : emptyUsage(),
    models,
    recordedCostUsd: recordedCostUsd ?? null,
    missing,
  };
}

function countSubagents(session: Session, agents: Record<string, AgentInfo>): number {
  const ids = new Set(Object.keys(agents));
  const visit = (steps: Session['steps']) => {
    for (const s of steps) {
      if (s.kind !== 'tool' || !s.subagent) continue;
      ids.add(s.subagent.agentId);
      visit(s.subagent.steps);
    }
  };
  visit(session.steps);
  return ids.size;
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${formatCount(n)} ${n === 1 ? one : many}`;

/** Cost as words: "$1.20", "$1.20 or more" when some models have no price, or "unknown". */
export function costWords({ costUsd, unpriced }: Usage): string {
  if (unpriced === 0) return formatUsd(costUsd);
  return costUsd === 0 ? 'cost unknown' : `${formatUsd(costUsd)} or more`;
}

/** "Changed 12 files (+340 −90), ran 23 commands (2 failed), 1 call declined, 41m 05s, ~$1.20" */
export function headline(s: Summary): string {
  const parts: string[] = [];
  parts.push(
    s.files === 0
      ? 'Changed no files'
      : `Changed ${plural(s.files, 'file')} (+${formatCount(s.added)} −${formatCount(s.removed)})`,
  );
  if (s.commands > 0) {
    const failed = s.commandsFailed > 0 ? ` (${formatCount(s.commandsFailed)} failed)` : '';
    parts.push(`ran ${plural(s.commands, 'command')}${failed}`);
  } else parts.push('ran no commands');
  if (s.declined > 0) parts.push(`${plural(s.declined, 'call')} declined`);
  if (s.activeMs > 0) parts.push(formatDuration(s.activeMs));
  const tokens = totalTokens(s.usage);
  if (tokens > 0) {
    const cost = costWords(s.usage);
    parts.push(cost.startsWith('$') ? `~${cost}` : cost);
  }
  return parts.join(', ');
}
