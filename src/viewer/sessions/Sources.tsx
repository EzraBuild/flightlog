import type { ReactNode } from 'react';
import type { LogSource } from '../../core/api';
import { tildePath } from '../../core/format';
import { AGENT_LABEL, type AgentKind } from '../../core/model';

/** How long each agent keeps its logs. Checked in their docs on 2026-12-17. */
const RETENTION: Record<AgentKind, ReactNode> = {
  'claude-code': (
    <>
      Deletes sessions after 30 days. Set <code>cleanupPeriodDays</code> in its settings to keep
      them longer.
    </>
  ),
  codex: 'Its documentation does not mention deleting sessions.',
  gemini: (
    <>
      Deletes sessions after 30 days. Set <code>general.sessionRetention</code> in its settings to
      keep them longer.
    </>
  ),
};

/** Where the logs of each agent are, whether they were found, and how long they last. */
export function Sources({ sources, home }: { sources: LogSource[]; home: string }) {
  return (
    <div className="sources-grid">
      {sources.map((s) => (
        <div key={s.agent} className="source">
          <h3>
            {AGENT_LABEL[s.agent]}
            <span className={s.problem ? 'label bad' : 'label'}>
              {s.problem ? 'Cannot read' : s.found ? 'Found' : 'Not found'}
            </span>
          </h3>
          <code>{tildePath(s.dir, home)}</code>
          <p>{RETENTION[s.agent]}</p>
        </div>
      ))}
    </div>
  );
}
