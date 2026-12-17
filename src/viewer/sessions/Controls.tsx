import { useEffect, useMemo, useRef } from 'react';
import type { SessionRow } from '../../core/api';
import { AGENT_LABEL, type AgentKind } from '../../core/model';
import { CloseIcon, SearchIcon } from '../ui/icons';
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
      <TextFilter text={view.text} onChange={(text) => onChange({ text })} />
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

function TextFilter({ text, onChange }: { text: string; onChange: (text: string) => void }) {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof Element && e.target.matches('input, select, textarea');
      if (e.key !== '/' || typing || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      input.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <label className="field">
      <SearchIcon />
      <span className="sr-only">Filter sessions</span>
      <input
        ref={input}
        type="search"
        placeholder="Filter by title, branch, model"
        value={text}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onChange('');
        }}
      />
      {text ? (
        <button
          type="button"
          aria-label="Clear filter"
          onClick={() => {
            onChange('');
            input.current?.focus();
          }}
        >
          <CloseIcon />
        </button>
      ) : (
        <kbd aria-hidden="true">/</kbd>
      )}
    </label>
  );
}
