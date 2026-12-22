import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { SessionDetail } from '../../core/api';
import { touchFinder } from '../../core/files';
import { formatCount } from '../../core/format';
import { basename } from '../../core/paths';
import { QueryContext } from '../code/Mark';
import { FileTree } from '../replay/FileTree';
import { PlayerBar } from '../replay/PlayerBar';
import { useFollow } from '../replay/useFollow';
import { SPEEDS, usePlayer } from '../replay/usePlayer';
import type { Speed } from '../../core/replay';
import { SearchField } from '../ui/SearchField';
import {
  closedRuns,
  countFilters,
  FILTERS,
  upTo,
  visibleRows,
  type Filter,
  type TimelineView,
} from '../timeline/rows';
import { Timeline, type TimelineHandle } from '../timeline/Timeline';
import { SessionHead, SessionProblems } from './SessionHead';
import { SummaryPanel } from './SummaryPanel';
import type { SessionSource } from './source';
import { agentPath } from './agentPath';
import { useTimeline } from './useTimeline';
import './session.css';

/** Height of the bars that stay at the top and the bottom, plus a little air. */
const TOP_INSET = 55 + 58 + 12;
const BOTTOM_INSET = 65 + 12;

const EVERYTHING: TimelineView = { filter: 'all', query: '', file: null };

const plural = (n: number, noun: string) => `${formatCount(n)} ${noun}${n === 1 ? '' : 's'}`;

interface SessionViewProps {
  detail: SessionDetail;
  source: SessionSource;
  hrefOf: (step: string) => string;
  /** The step the address points at. */
  step: string | null;
  /** Link back to the list. Exported files have none. */
  back?: ReactNode;
  /** Start the replay as soon as the page opens, at its usual speed or at this one. */
  autoplay?: boolean | Speed;
  /** Things to do with the session, such as exporting it. */
  actions?: ReactNode;
}

/** One session. Used by the local viewer and by exported files. */
export function SessionView(props: SessionViewProps) {
  const { detail, source, hrefOf, step, back, autoplay = false } = props;
  const { session, agents, home } = detail;
  const { cwd } = session.meta;
  const { rows, levels, openRuns, runs, actions, openAgents } = useTimeline(
    session.steps,
    agents,
    source,
    hrefOf,
  );
  const touched = useMemo(() => touchFinder(agents, cwd), [agents, cwd]);
  const touches = useMemo(() => session.steps.map(touched), [session.steps, touched]);

  const [view, setView] = useState(EVERYTHING);
  // Typing stays quick: the timeline may follow a moment later.
  const shown = useDeferredValue(view);
  const matching = useMemo(
    () => visibleRows(rows, shown, agents, openRuns, touched),
    [rows, shown, agents, openRuns, touched],
  );
  const counts = useMemo(() => countFilters(rows, agents, openRuns), [rows, agents, openRuns]);
  const closed = useMemo(() => closedRuns(rows, openRuns), [rows, openRuns]);

  const player = usePlayer(session.steps);
  const { index } = player;
  const visible = useMemo(
    () => (index === null ? matching : upTo(matching, index)),
    [matching, index],
  );
  const started = useRef(false);
  useEffect(() => {
    if (!autoplay || started.current) return;
    started.current = true;
    if (autoplay !== true) player.setSpeed(autoplay);
    player.toggle();
  }, [autoplay, player]);
  const { behind, catchUp } = useFollow(index !== null, player.playing && player.speed <= 2);

  useFollowGrowth(session.steps.length, index === null && shown === view && view === EVERYTHING);

  const [current, setCurrent] = useState<string | null>(step);
  const timeline = useRef<TimelineHandle>(null);

  // A step to scroll to. A new object each time, so the same step can be asked for twice.
  const [target, setTarget] = useState(step === null ? null : { id: step });
  const reached = useRef<object | null>(null);
  const opened = useRef<object | null>(null);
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
    const at = visible.findIndex((r) => r.step.id === target.id);
    if (at === -1) {
      // A step inside subagents: open them, and come back when their steps are there.
      if (opened.current === target) return;
      opened.current = target;
      const path = agentPath(target.id, agents, session.steps);
      if (path.length) openAgents(path, (id) => Object.hasOwn(agents, id));
      return;
    }
    reached.current = target;
    timeline.current?.reveal(at);
  }, [target, visible, shown, view, agents, session.steps, openAgents]);

  const move = (by: number) => {
    if (visible.length === 0) return;
    const at = visible.findIndex((r) => r.step.id === current);
    const next = at === -1 ? 0 : Math.min(visible.length - 1, Math.max(0, at + by));
    setCurrent(visible[next]!.step.id);
    timeline.current?.reveal(next, true);
  };

  useKeys((e, el) => {
    const onStep = el?.matches('article.step') ?? false;
    const onControl = el?.matches('button, a, summary') ?? false;
    const speed = SPEEDS[Number(e.key) - 1];
    if (e.key === 'j' || (e.key === 'ArrowDown' && onStep)) move(1);
    else if (e.key === 'k' || (e.key === 'ArrowUp' && onStep)) move(-1);
    else if (e.key === 'Enter' && onStep) {
      el!.querySelector<HTMLElement>('button.step-head, button.run')?.click();
    } else if (e.key === ' ' && !onControl) player.toggle();
    else if (e.key === 'ArrowRight') player.step(1);
    else if (e.key === 'ArrowLeft') player.step(-1);
    else if (e.key === 'Escape' && index !== null) player.stop();
    else if (speed !== undefined && /^\d$/.test(e.key)) player.setSpeed(speed);
    else return false;
    return true;
  });

  const { filter, query, file } = shown;
  const filtered = filter !== 'all' || query.trim() !== '' || file !== null;
  const now = index === null ? null : (session.steps[index]?.id ?? null);

  return (
    <QueryContext value={query}>
      <main className="page session">
        <SessionHead detail={detail} back={back} actions={props.actions} />
        <SummaryPanel detail={detail} />
        <SessionProblems detail={detail} />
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
            onChange={(text) => setView({ ...view, query: text })}
          />
        </div>
        <div className="session-columns">
          <FileTree
            touches={touches}
            cwd={cwd}
            home={home}
            index={index}
            selected={view.file}
            onSelect={(path) => setView({ ...view, file: path })}
          />
          <div className="session-main">
            {filtered && (
              <div className="filtered" role="status">
                <span>
                  {plural(matching.length, 'step')} of {formatCount(rows.length)}
                  {file !== null && ` with ${basename(file)}`}
                  {query.trim() && closed > 0 && (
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
            {rows.length > 0 && matching.length === 0 && (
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
              now={now}
              topInset={TOP_INSET}
              bottomInset={BOTTOM_INSET}
            />
            {behind && (
              <button type="button" className="button catch-up" onClick={catchUp}>
                Go to the newest step
              </button>
            )}
          </div>
        </div>
        {session.steps.length > 0 && <PlayerBar player={player} steps={session.steps} />}
      </main>
    </QueryContext>
  );
}

/**
 * When the session grows while the page is scrolled to its end, stay at the end,
 * like a terminal. Anywhere else, the page stays where it is.
 */
function useFollowGrowth(steps: number, enabled: boolean): void {
  const atEnd = useRef(false);
  useEffect(() => {
    const check = () => {
      const el = document.documentElement;
      atEnd.current = el.scrollHeight - window.innerHeight - window.scrollY < 48;
    };
    check();
    window.addEventListener('scroll', check, { passive: true });
    return () => window.removeEventListener('scroll', check);
  }, []);
  const before = useRef(steps);
  useEffect(() => {
    const grew = steps > before.current;
    before.current = steps;
    if (!grew || !enabled || !atEnd.current) return;
    // Once now, and once more when the new rows have been measured.
    const end = () => window.scrollTo({ top: document.documentElement.scrollHeight });
    end();
    const frame = requestAnimationFrame(() => requestAnimationFrame(end));
    return () => cancelAnimationFrame(frame);
  }, [steps, enabled]);
}

/** Keys that work anywhere on the page, except while typing. The handler says if it used one. */
function useKeys(handle: (e: KeyboardEvent, el: Element | null) => boolean): void {
  const latest = useRef(handle);
  useEffect(() => {
    latest.current = handle;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (e.ctrlKey || e.metaKey || e.altKey || el?.matches('input, select, textarea')) return;
      // A focused piece of code scrolls sideways with the arrow keys.
      if (el?.matches('.code, .md-table') && e.key.startsWith('Arrow')) return;
      if (latest.current(e, el)) e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}
