import { useMemo } from 'react';
import type { SessionRow } from '../../core/api';
import { AGENT_LABEL, type AgentKind } from '../../core/model';
import { SearchField } from '../ui/SearchField';
import { SORTS, type Project, type SortKey, type View } from './view';

const AGENTS = Object.keys(AGENT_LABEL) as AgentKind[];

interface ControlsProps {
  sessions: SessionRow[];
  projects: Project[];
  view: View;
  onChange: (part: Partial<View>) => void;
}

export function Controls({ sessions, projects, view, onChange }: ControlsProps) {
  const agents = useMemo(() => {
    const used = new Set(sessions.map((s) => s.agent));
    return AGENTS.filter((a) => used.has(a));
  }, [sessions]);

  return (
    <>
      <SearchField
        label="Filter sessions"
        placeholder="Filter by title, branch, model"
        text={view.text}
        onChange={(text) => onChange({ text })}
      />
      {agents.length > 1 && (
        <div className="choice" role="group" aria-label="Agent">
          {(['all', ...agents] as const).map((a) => (
            <button
              key={a}
              type="button"
              aria-pressed={view.agent === a}
              onClick={() => onChange({ agent: a })}
            >
              {a === 'all' ? 'All' : AGENT_LABEL[a]}
            </button>
          ))}
        </div>
      )}
      <select
        className="select only-narrow"
        aria-label="Project"
        value={view.project ?? 'all'}
        onChange={(e) => onChange({ project: e.target.value === 'all' ? null : e.target.value })}
      >
        <option value="all">All projects</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} ({p.count})
          </option>
        ))}
      </select>
      <select
        className="select only-cards"
        aria-label="Sort by"
        value={view.sort}
        onChange={(e) => {
          const sort = e.target.value as SortKey;
          onChange({ sort, desc: sort !== 'title' });
        }}
      >
        {Object.entries(SORTS).map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
    </>
  );
}
