import type { SessionDetail } from '../../core/api';
import type { Step } from '../../core/model';

/**
 * The subagents a step is in, outermost first. Steps of subagents have ids that
 * start with the subagent's id and a dot.
 */
export function agentPath(
  stepId: string,
  agents: SessionDetail['agents'],
  steps: readonly Step[],
): string[] {
  const dot = stepId.indexOf('.');
  if (dot < 1) return [];
  const id = stepId.slice(0, dot);
  if (Object.hasOwn(agents, id)) {
    const out: string[] = [];
    for (let at: string | null = id; at !== null && !out.includes(at);) {
      out.unshift(at);
      at = Object.hasOwn(agents, at) ? agents[at]!.parent : null;
    }
    return out;
  }
  // Subagents that came with the session (exports, older logs): find the way down.
  const find = (list: readonly Step[], path: string[]): string[] | null => {
    for (const s of list) {
      if (s.kind !== 'tool' || !s.subagent) continue;
      const next = [...path, s.subagent.agentId];
      if (s.subagent.agentId === id) return next;
      const deeper = find(s.subagent.steps, next);
      if (deeper) return deeper;
    }
    return null;
  };
  return find(steps, []) ?? [];
}
