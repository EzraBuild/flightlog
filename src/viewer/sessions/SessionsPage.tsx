import { useDeferredValue, useMemo, useState, type CSSProperties } from 'react';
import type { SessionList } from '../../core/api';
import { formatCompact, formatCount, formatDuration, tildePath } from '../../core/format';
import { AGENT_LABEL } from '../../core/model';
import { Notice } from '../ui/Notice';
import { Controls } from './Controls';
import { costText, SessionTable } from './SessionTable';
import { Sources } from './Sources';
import { useSessionList, type ListState } from './useSessionList';
import { useView } from './useView';
import {
  applyView,
  isFiltered,
  listProjects,
  sumTotals,
  type Project,
  type SortKey,
  type Sum,
  type View,
} from './view';
import './sessions.css';

/** Rows on screen before "Show more". Enough for most people, and quick to draw. */
const PAGE = 200;

export function SessionsPage() {
  const state = useSessionList();
  const { list, problem } = state;
  return (
    <main className="page">
      <Problems {...state} />
      {list === null ? (
        problem === null && <Loading />
      ) : list.sessions.length === 0 ? (
        <Empty list={list} />
      ) : (
        <Browser list={list} />
      )}
    </main>
  );
}

function Problems({ list, problem }: ListState) {
  return (
    <>
      {problem === 'offline' && (
        <Notice title="Flightreel is not running.">
          Start it again with <code>npx flightreel</code>. This page reconnects by itself
          {list ? ' and shows the last list it got until then.' : '.'}
        </Notice>
      )}
      {problem !== null && problem !== 'offline' && (
        <Notice title="Could not list your sessions.">{problem.message} Trying again.</Notice>
      )}
      {list?.sources
        .filter((s) => s.problem)
        .map((s) => (
          <Notice key={s.agent} title={`Could not read the ${AGENT_LABEL[s.agent]} logs.`}>
            {s.problem}
          </Notice>
        ))}
      {list?.cacheError && (
        <Notice title="Could not save the list.">
          Everything works, but the next start has to read all logs again. Check the folder{' '}
          <code>{tildePath(list.cacheDir, list.home)}</code>. {list.cacheError}
        </Notice>
      )}
    </>
  );
}

function Loading() {
  return (
    <div role="status">
      <div className="message-page">
        <h1>
          Looking for sessions <span className="dim">on this computer</span>
        </h1>
      </div>
      <div className="skeleton" aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i}>
            <i />
            <i />
            <i />
          </div>
        ))}
      </div>
    </div>
  );
}

function Empty({ list }: { list: SessionList }) {
  return (
    <>
      <div className="message-page">
        <h1>
          No sessions yet. <span className="dim">Run an agent and it shows up here.</span>
        </h1>
        <p>
          Flightreel reads the logs that coding agents save on this computer. It found none in the
          folders below. Start Claude Code, Codex or Gemini CLI in a project, give it a task, and
          this page fills in by itself.
        </p>
      </div>
      <section className="rule sources" aria-labelledby="sources">
        <h2 id="sources" className="label">
          Where it looked
        </h2>
        <Sources sources={list.sources} home={list.home} />
      </section>
    </>
  );
}

function Browser({ list }: { list: SessionList }) {
  const [saved, change] = useView();
  const [limit, setLimit] = useState(PAGE);
  const { sessions } = list;
  const projects = useMemo(() => listProjects(sessions), [sessions]);
  const names = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const view = useMemo(() => {
    // A saved project can be gone by now.
    const known = saved.project === null || names.has(saved.project);
    return known ? saved : { ...saved, project: null };
  }, [names, saved]);
  // Typing stays quick: the table may follow a moment later.
  const shown = useDeferredValue(view);
  const rows = useMemo(() => applyView(sessions, shown), [sessions, shown]);
  const sum = useMemo(() => sumTotals(rows), [rows]);

  const filter = (part: Partial<View>) => {
    setLimit(PAGE);
    change(part);
  };
  const sort = (key: SortKey) =>
    change(view.sort === key ? { desc: !view.desc } : { sort: key, desc: key !== 'title' });

  return (
    <>
      <section className="intro">
        <h1 aria-live="polite">
          {count(rows.length, 'session')}{' '}
          <span className="dim">
            {isFiltered(shown)
              ? `of ${formatCount(sessions.length)}`
              : `in ${count(projects.length, 'project')}`}
          </span>
        </h1>
        <Totals sum={sum} />
      </section>
      <div className="rule columns">
        <Projects
          projects={projects}
          total={sessions.length}
          selected={view.project}
          onSelect={(project) => filter({ project })}
        />
        <section aria-labelledby="sessions">
          <div className="sessions-head">
            <h2 id="sessions" className="label section-label">
              {list.reading ? `Reading ${list.reading.done} of ${list.reading.total}` : 'Sessions'}
            </h2>
            <Controls sessions={sessions} projects={projects} view={view} onChange={filter} />
          </div>
          <Reading reading={list.reading} />
          {rows.length > 0 ? (
            <SessionTable
              rows={rows.slice(0, limit)}
              projectNames={names}
              view={view}
              onSort={sort}
            />
          ) : (
            <div className="no-match">
              <strong>No session matches.</strong>
              <p>The filter looks at titles, folders, branches, agents and models.</p>
              <button
                type="button"
                className="button"
                onClick={() => filter({ agent: 'all', project: null, text: '' })}
              >
                Clear filters
              </button>
            </div>
          )}
          {rows.length > limit && (
            <div className="after-list">
              <button type="button" className="button" onClick={() => setLimit(limit + PAGE)}>
                Show {Math.min(PAGE, rows.length - limit)} more
              </button>
              <span className="dim">
                {formatCount(limit)} of {formatCount(rows.length)}
              </span>
            </div>
          )}
        </section>
      </div>
      <section className="rule sources" aria-labelledby="sources">
        <h2 id="sources" className="label section-label">
          Where the logs are
        </h2>
        <Sources sources={list.sources} home={list.home} />
      </section>
    </>
  );
}

const count = (n: number, noun: string) => `${formatCount(n)} ${noun}${n === 1 ? '' : 's'}`;

function Totals({ sum }: { sum: Sum }) {
  const cost = costText(sum.costUsd, sum.unpriced);
  return (
    <dl className="totals">
      <div>
        <dt className="label">Active time</dt>
        <dd>{formatDuration(sum.activeMs)}</dd>
      </div>
      <div>
        <dt className="label">Tokens</dt>
        <dd>{formatCompact(sum.tokens)}</dd>
      </div>
      <div title={cost.note ?? 'What these tokens cost at API list prices'}>
        <dt className="label">Est. cost</dt>
        <dd>{cost.text}</dd>
      </div>
      <div>
        <dt className="label">Lines changed</dt>
        <dd>
          <span className="good">+{formatCompact(sum.added)}</span>
          <small className="bad">−{formatCompact(sum.removed)}</small>
        </dd>
      </div>
    </dl>
  );
}

interface ProjectsProps {
  projects: Project[];
  total: number;
  selected: string | null;
  onSelect: (id: string | null) => void;
}

function Projects({ projects, total, selected, onSelect }: ProjectsProps) {
  const item = (id: string | null, name: string, sessions: number, path?: string) => (
    <li key={id ?? 'all'}>
      <button
        type="button"
        className="project"
        aria-pressed={selected === id}
        title={path}
        onClick={() => onSelect(id)}
      >
        <span>{name}</span>
        <span className="num">{formatCount(sessions)}</span>
      </button>
    </li>
  );
  return (
    <nav className="projects" aria-labelledby="projects">
      <div className="projects-inner">
        <h2 id="projects" className="label section-label">
          Projects
        </h2>
        <ul>
          {item(null, 'All projects', total)}
          {projects.map((p) => item(p.id, p.name, p.count, p.path))}
        </ul>
      </div>
    </nav>
  );
}

function Reading({ reading }: { reading: SessionList['reading'] }) {
  const done = (part: number) => ({ '--done': part }) as CSSProperties;
  if (!reading) return <div className="reading" style={done(0)} />;
  return (
    <div
      className="reading"
      role="progressbar"
      aria-label="Reading logs"
      aria-valuemin={0}
      aria-valuemax={reading.total}
      aria-valuenow={reading.done}
      style={done(reading.done / reading.total)}
    />
  );
}
