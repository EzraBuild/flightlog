import { useCallback, useMemo, useState } from 'react';
import type { AgentInfo } from '../../core/api';
import type { Step, ToolStep } from '../../core/model';
import { flatten, type Row, type Run } from '../timeline/rows';
import type { Level, StepActions } from '../timeline/StepCard';
import type { SessionSource } from './source';

const EMPTY_RUNS: ReadonlyMap<string, Run> = new Map();

export interface TimelineState {
  /** Every step, with the steps of opened subagents in place. */
  rows: Row[];
  levels: ReadonlyMap<string, Level>;
  openRuns: ReadonlySet<string>;
  runs: ReadonlyMap<string, Run>;
  actions: StepActions;
  openAgents: (ids: readonly string[], unloaded: (id: string) => boolean) => void;
}

/** Which steps and subagents are open, and the steps of subagents read so far. */
export function useTimeline(
  steps: readonly Step[],
  source: SessionSource,
  hrefOf: (id: string) => string,
): TimelineState {
  const [levels, setLevels] = useState<ReadonlyMap<string, Level>>(() => new Map());
  const [openRuns, setOpenRuns] = useState<ReadonlySet<string>>(() => new Set());
  const [runs, setRuns] = useState(EMPTY_RUNS);

  const setLevel = useCallback((id: string, level: Level) => {
    setLevels((prev) => {
      const next = new Map(prev);
      if (level === 0) next.delete(id);
      else next.set(id, level);
      return next;
    });
  }, []);

  const load = useCallback(
    async (id: string) => {
      const set = (run: Run) => setRuns((prev) => new Map(prev).set(id, run));
      set({ state: 'loading' });
      try {
        set({ state: 'ready', steps: await source.subagent(id) });
      } catch (err) {
        set({ state: 'error', message: (err as Error).message });
      }
    },
    [source],
  );

  const toggleRun = useCallback(
    (step: ToolStep) => {
      const { agentId, unloaded } = step.subagent!;
      const opening = !openRuns.has(agentId);
      setOpenRuns((prev) => {
        const next = new Set(prev);
        if (!next.delete(agentId)) next.add(agentId);
        return next;
      });
      const known = runs.get(agentId);
      if (opening && unloaded && (!known || known.state === 'error')) void load(agentId);
    },
    [openRuns, runs, load],
  );

  /** Open subagents, outermost first, and read the ones that are not loaded yet. */
  const openAgents = useCallback(
    (ids: readonly string[], unloaded: (id: string) => boolean) => {
      setOpenRuns((prev) => new Set([...prev, ...ids]));
      for (const id of ids) if (unloaded(id) && !runs.has(id)) void load(id);
    },
    [runs, load],
  );

  const rows = useMemo(() => flatten(steps, openRuns, runs), [steps, openRuns, runs]);
  const actions = useMemo(() => ({ setLevel, toggleRun, hrefOf }), [setLevel, toggleRun, hrefOf]);
  return { rows, levels, openRuns, runs, actions, openAgents };
}

export type Agents = Record<string, AgentInfo>;
