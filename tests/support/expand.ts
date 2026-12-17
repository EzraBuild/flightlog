import type { Step } from '../../src/core/model';
import type { OpenSession } from '../../src/node/open';

/** Load every subagent of an opened session, at any depth, in place. */
export async function expandAll(open: OpenSession, steps = open.session.steps): Promise<Step[]> {
  for (const s of steps) {
    if (s.kind !== 'tool' || !s.subagent?.unloaded) continue;
    s.subagent.steps = await expandAll(open, await open.subagentSteps(s.subagent.agentId));
    delete s.subagent.unloaded;
  }
  return steps;
}
