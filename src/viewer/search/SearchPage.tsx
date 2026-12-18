import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { formatCount, formatDay, formatTime } from '../../core/format';
import { AGENT_LABEL } from '../../core/model';
import { SEARCH_KINDS, type SearchKind, type SessionHits } from '../../core/search';
import { Mark, QueryContext } from '../code/Mark';
import { sessionHref } from '../route';
import { SearchField } from '../ui/SearchField';
import { useSearch } from './useSearch';
import './search.css';

const KEY = 'flightreel-search';

function load(): { query: string; kind: SearchKind } {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as {
      query?: string;
      kind?: string;
    };
    const kind = saved.kind && Object.hasOwn(SEARCH_KINDS, saved.kind) ? saved.kind : 'all';
    return { query: saved.query ?? '', kind: kind as SearchKind };
  } catch {
    return { query: '', kind: 'all' };
  }
}

const plural = (n: number, noun: string) => `${formatCount(n)} ${noun}${n === 1 ? '' : 's'}`;

/**
 * Search inside every session, for example for when a file was changed. The words
 * stay out of the address, like the filters of the list.
 */
export function SearchPage() {
  const [{ query, kind }, setSearch] = useState(load);
  useEffect(() => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ query, kind }));
    } catch {
      // Storage is blocked: the search lasts until a reload.
    }
  }, [query, kind]);
  useEffect(() => {
    document.title = 'Search - Flightreel';
    return () => {
      document.title = 'Flightreel';
    };
  }, []);
  const state = useSearch(query, kind);
  // Newest first, whatever order the logs were read in.
  const sessions = useMemo(
    () => [...state.sessions].sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0)),
    [state.sessions],
  );
  const { progress, finished } = state;

  let status: string;
  if (state.error) status = `Could not search. ${state.error}`;
  else if (!state.query) {
    status =
      kind === 'files'
        ? 'Type part of a file name, such as auth.ts, to see when an agent changed it.'
        : 'Type a word, a command or part of a file name.';
  } else if (finished) {
    status =
      finished.sessions === 0
        ? 'Nothing found. Steps of subagents are not searched.'
        : `${plural(finished.hits, 'step')} in ${plural(finished.sessions, 'session')}. Steps of subagents are not searched.`;
  } else {
    const where = progress
      ? ` ${formatCount(progress.done)} of ${formatCount(progress.total)} sessions`
      : '';
    const sofar = sessions.length ? ` ${plural(sessions.length, 'session')} so far.` : '';
    status = `Searching${where}.${sofar}`;
  }

  return (
    <main className="page search-page">
      <header className="session-head">
        <h1>
          Search every session.{' '}
          <span className="dim">Prompts, commands, output and changed files.</span>
        </h1>
      </header>
      <div className="rule tools">
        <div className="choice" role="group" aria-label="Look in">
          {(Object.entries(SEARCH_KINDS) as [SearchKind, string][]).map(([key, name]) => (
            <button
              key={key}
              type="button"
              aria-pressed={kind === key}
              onClick={() => setSearch({ query, kind: key })}
            >
              {name}
            </button>
          ))}
        </div>
        <SearchField
          label="Search every session"
          placeholder={kind === 'files' ? 'auth.ts' : 'Search every session'}
          text={query}
          onChange={(text) => setSearch({ query: text, kind })}
        />
      </div>
      {progress ? (
        <div
          className="reading"
          role="progressbar"
          aria-label="Searching the logs"
          aria-valuemin={0}
          aria-valuemax={progress.total}
          aria-valuenow={progress.done}
          style={{ '--done': progress.done / progress.total } as CSSProperties}
        />
      ) : (
        <div className="reading" style={{ '--done': 0 } as CSSProperties} />
      )}
      <p className="search-status" role="status">
        {status}
      </p>
      <QueryContext value={state.query}>
        <ol className="results">
          {sessions.map((s) => (
            <Result key={s.key} hits={s} />
          ))}
        </ol>
      </QueryContext>
    </main>
  );
}

function Result({ hits: s }: { hits: SessionHits }) {
  return (
    <li className="result">
      <h2>
        <a href={sessionHref(s.key)}>{s.title || 'Untitled session'}</a>
      </h2>
      <p className="sub">
        <span>{AGENT_LABEL[s.agent]}</span>
        {s.cwd && <span>{s.cwd}</span>}
        {s.endedAt !== null && <span>{formatDay(s.endedAt)}</span>}
      </p>
      <ul>
        {s.hits.map((h) => (
          <li key={h.stepId}>
            <a className="hit" href={sessionHref(s.key, h.stepId)}>
              <span className="num dim">{h.ts === null ? '' : formatTime(h.ts)}</span>
              <span className={h.failed ? 'label bad' : 'label'}>{h.label}</span>
              <span className="hit-text">
                <Mark text={h.text} />
              </span>
            </a>
          </li>
        ))}
      </ul>
      {s.more > 0 && (
        <p className="more-hits dim">
          {plural(s.more, 'more step')} in this session. Open it and search there to see all.
        </p>
      )}
    </li>
  );
}
