import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { SessionDetail } from '../../core/api';
import { formatCount, formatDay, formatTime, tildePath } from '../../core/format';
import { AGENT_LABEL } from '../../core/model';
import { QueryContext } from '../code/Mark';
import { Notice } from '../ui/Notice';
import { SearchField } from '../ui/SearchField';
import {
  closedRuns,
  countFilters,
  FILTERS,
  visibleRows,
  type Filter,
  type TimelineView,
} from '../timeline/rows';
import { Timeline, type TimelineHandle } from '../timeline/Timeline';
import type { SessionSource } from './source';
import { useTimeline } from './useTimeline';
import './session.css';

/** Height of the bars that stay at the top, plus a little air. */
const TOP_INSET = 56 + 57 + 12;

const EVERYTHING: TimelineView = { filter: 'all', query: '' };

const plural = (n: number, noun: string) => `${formatCount(n)} ${noun}${n === 1 ? '' : 's'}`;

interface SessionViewProps {
  detail: SessionDetail;
  source: SessionSource;
  hrefOf: (step: string) => string;
  /** The step the address points at. */
  step: string | null;
  /** Link back to the list. Exported files have none. */
  back?: ReactNode;
}

/** One session. Used by the local viewer and by exported files. */
export function SessionView({ detail, source, hrefOf, step, back }: SessionViewProps) {
  const { session, agents, home } = detail;
  const { rows, levels, openRuns, runs, actions } = useTimeline(session.steps, source, hrefOf);
  const [view, setView] = useState(EVERYTHING);
  // Typing stays quick: the timeline may follow a moment later.
  const shown = useDeferredValue(view);
  const visible = useMemo(
    () => visibleRows(rows, shown, agents, openRuns),
    [rows, shown, agents, openRuns],
  );
  const counts = useMemo(() => countFilters(rows, agents, openRuns), [rows, agents, openRuns]);
  const [current, setCurrent] = useState<string | null>(step);
  const timeline = useRef<TimelineHandle>(null);

  // A step to scroll to. A new object each time, so the same step can be asked for twice.
  const [target, setTarget] = useState(step === null ? null : { id: step });
  const reached = useRef<object | null>(null);
  /** Show one step among all the others. */
  const goTo = (id: string) => {
    setTarget({ id });
    setView(EVERYTHING);
    setCurrent(id);
  };
  const [address, setAddress] = useState(step);
  if (address !== step) {
    setAddress(step);
    if (step) goTo(step);
  }
  useEffect(() => {
    // Not before the timeline shows all steps again.
    if (!target || reached.current === target || shown !== view) return;
    const index = visible.findIndex((r) => r.step.id === target.id);
    if (index === -1) return;
    reached.current = target;
    timeline.current?.reveal(index);
  }, [target, visible, shown, view]);

  const move = useCallback(
    (by: number) => {
      if (visible.length === 0) return;
      const at = visible.findIndex((r) => r.step.id === current);
      const next = at === -1 ? 0 : Math.min(visible.length - 1, Math.max(0, at + by));
      setCurrent(visible[next]!.step.id);
      timeline.current?.reveal(next, true);
    },
    [visible, current],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (e.ctrlKey || e.metaKey || e.altKey || el?.matches('input, select, textarea')) return;
      const onStep = el?.matches('article.step') ?? false;
      const by =
        e.key === 'j' || (e.key === 'ArrowDown' && onStep)
          ? 1
          : e.key === 'k' || (e.key === 'ArrowUp' && onStep)
            ? -1
            : 0;
      if (by) {
        e.preventDefault();
        move(by);
      } else if (e.key === 'Enter' && onStep) {
        e.preventDefault();
        el!.querySelector<HTMLElement>('button.step-head, button.run')?.click();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [move]);

  const filtered = shown.filter !== 'all' || shown.query.trim() !== '';
  const closed = useMemo(() => closedRuns(rows, openRuns), [rows, openRuns]);

  return (
    <QueryContext value={shown.query}>
      <main className="page session">
        <Head detail={detail} home={home} back={back} />
        <Problems detail={detail} />
        <div className="rule tools">
          <div className="choice" role="group" aria-label="Show">
            {(Object.entries(FILTERS) as [Filter, string][]).map(([key, name]) => (
              <button
                key={key}
                type="button"
                aria-pressed={view.filter === key}
                onClick={() => setView({ ...view, filter: key })}
              >
                {name} <span className="num">{formatCount(counts[key])}</span>
              </button>
            ))}
          </div>
          <SearchField
            label="Search in this session"
            placeholder="Search in this session"
            text={view.query}
            onChange={(query) => setView({ ...view, query })}
          />
        </div>
        {filtered && (
          <div className="filtered" role="status">
            <span>
              {plural(visible.length, 'step')} of {formatCount(rows.length)}
              {shown.query.trim() && closed > 0 && (
                <span className="dim">
                  {' '}
                  {closed === 1
                    ? 'One subagent is closed and was not searched.'
                    : `${formatCount(closed)} subagents are closed and were not searched.`}
                </span>
              )}
            </span>
            <button
              type="button"
              className="link"
              onClick={() =>
                current && visible.some((r) => r.step.id === current)
                  ? goTo(current)
                  : setView(EVERYTHING)
              }
            >
              Show all steps
            </button>
          </div>
        )}
        {rows.length === 0 && (
          <div className="no-match">
            <strong>This session has no steps.</strong>
            <p>The log exists, but nothing was said or done in it.</p>
          </div>
        )}
        {rows.length > 0 && visible.length === 0 && (
          <div className="no-match">
            <strong>No step matches.</strong>
            <p>Search looks at prompts, messages, commands, output, file names and changes.</p>
          </div>
        )}
        <Timeline
          ref={timeline}
          rows={visible}
          levels={levels}
          openRuns={openRuns}
          runs={runs}
          agents={agents}
          current={current}
          onCurrent={setCurrent}
          actions={actions}
          topInset={TOP_INSET}
        />
      </main>
    </QueryContext>
  );
}

function Head({ detail, home, back }: { detail: SessionDetail; home: string; back: ReactNode }) {
  const { meta } = detail.session;
  const { startedAt, endedAt } = meta;
  const day = startedAt === null ? null : formatDay(startedAt);
  const sameDay = day !== null && endedAt !== null && day === formatDay(endedAt);
  return (
    <header className="session-head">
      {back}
      <h1 tabIndex={-1}>{meta.title}</h1>
      <p className="facts-line">
        <span>{AGENT_LABEL[meta.agent]}</span>
        {meta.cwd && <span>{tildePath(meta.cwd, home)}</span>}
        {meta.gitBranch && <span>{meta.gitBranch}</span>}
        {meta.models.length > 0 && <span>{meta.models.join(', ')}</span>}
        {startedAt !== null && (
          <span>
            {day}, {formatTime(startedAt)}
            {endedAt !== null && (
              <>
                {' to '}
                {sameDay ? '' : `${formatDay(endedAt)}, `}
                {formatTime(endedAt)}
              </>
            )}
          </span>
        )}
      </p>
    </header>
  );
}

/** What could not be read from the log. */
function Problems({ detail }: { detail: SessionDetail }) {
  const { corruptLines, corruptLineNumbers, notes } = detail.session.warnings;
  if (corruptLines === 0 && notes.length === 0) return null;
  return (
    <div className="session-notes">
      {corruptLines > 0 && (
        <Notice title={`${plural(corruptLines, 'damaged line')} in the log skipped.`}>
          {corruptLines === 1 ? 'Line' : 'Lines'} {corruptLineNumbers.join(', ')}
          {corruptLines > corruptLineNumbers.length ? ' and more' : ''}. Everything else is shown.
        </Notice>
      )}
      {notes.map((n) => (
        <p key={n} className="note">
          {n}
        </p>
      ))}
    </div>
  );
}
