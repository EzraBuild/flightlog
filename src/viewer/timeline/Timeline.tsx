import { useWindowVirtualizer } from '@tanstack/react-virtual';
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import type { AgentInfo } from '../../core/api';
import { estimateHeight } from './estimate';
import { runOf, type Row, type Run } from './rows';
import { StepCard, type Level, type StepActions } from './StepCard';
import { useSkimming } from './useSkimming';
import './timeline.css';

export interface TimelineHandle {
  /** Scroll to a row and, when asked, move the keyboard focus to it. */
  reveal: (index: number, focus?: boolean) => void;
}

interface TimelineProps {
  rows: readonly Row[];
  levels: ReadonlyMap<string, Level>;
  openRuns: ReadonlySet<string>;
  runs: ReadonlyMap<string, Run>;
  agents: Record<string, AgentInfo>;
  /** Id of the step the keyboard is at. */
  current: string | null;
  onCurrent: (id: string) => void;
  actions: StepActions;
  /** During a replay: the step that just happened. */
  now: string | null;
  /** Height of the bars that stay at the top and the bottom of the window. */
  topInset: number;
  bottomInset: number;
  ref?: Ref<TimelineHandle>;
}

/** All steps on screen. Only the rows near the window exist in the page. */
export function Timeline(props: TimelineProps) {
  const { rows, levels, openRuns, runs, agents, current, onCurrent, actions, now, ref } = props;
  const { topInset, bottomInset } = props;
  const list = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  // Where the list starts in the page. Things above it can change height.
  useLayoutEffect(() => {
    const el = list.current!;
    const measure = () => setOffset(Math.round(el.getBoundingClientRect().top + window.scrollY));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    return () => observer.disconnect();
  }, []);

  // New functions would make it measure all rows again on every scroll.
  const estimateSize = useCallback((i: number) => estimateHeight(rows[i]!), [rows]);
  const getItemKey = useCallback((i: number) => rows[i]!.step.id, [rows]);
  const virtual = useWindowVirtualizer({
    count: rows.length,
    estimateSize,
    getItemKey,
    overscan: 6,
    scrollMargin: offset,
    scrollPaddingStart: topInset,
    scrollPaddingEnd: bottomInset,
  });

  const toFocus = useRef<number | null>(null);
  const focusRow = useCallback(() => {
    const index = toFocus.current;
    if (index === null) return;
    const step = list.current?.querySelector<HTMLElement>(`[data-index="${index}"] > article`);
    if (!step) return;
    toFocus.current = null;
    step.focus({ preventScroll: true });
  }, []);
  // A row far away only exists some frames after scrolling there.
  useEffect(focusRow);

  useImperativeHandle(
    ref,
    () => ({
      reveal(index, focus = false) {
        virtual.scrollToIndex(index, { align: focus ? 'auto' : 'start' });
        if (focus) {
          toFocus.current = index;
          focusRow();
        }
      },
    }),
    [virtual, focusRow],
  );

  // A replay scrolls by itself, and its steps must be drawn however fast it runs.
  const skimming = useSkimming() && now === null;
  const items = virtual.getVirtualItems();
  // Tab must reach the list even when the current step is not on screen.
  const entry = items.some((i) => rows[i.index]?.step.id === current)
    ? current
    : (rows[items.find((i) => i.end > (virtual.scrollOffset ?? 0) + topInset)?.index ?? 0]?.step
        .id ?? null);

  return (
    <div
      ref={list}
      className="steps"
      role="feed"
      aria-label="Session steps"
      style={{ height: virtual.getTotalSize() }}
    >
      {items.map((item) => {
        const row = rows[item.index]!;
        const { step } = row;
        const sub = step.kind === 'tool' ? step.subagent : undefined;
        return (
          <Slot
            key={item.key}
            index={item.index}
            top={item.start - offset}
            height={item.size}
            skimming={skimming}
            measure={virtual.measureElement}
            onFocus={() => onCurrent(step.id)}
          >
            <StepCard
              row={row}
              position={item.index + 1}
              total={rows.length}
              level={levels.get(step.id) ?? 0}
              current={step.id === (now ?? current)}
              arriving={step.id === now}
              reachable={step.id === entry}
              runOpen={sub !== undefined && openRuns.has(sub.agentId)}
              run={step.kind === 'tool' ? runOf(step, runs) : undefined}
              info={sub && agents[sub.agentId]}
              actions={actions}
            />
          </Slot>
        );
      })}
    </div>
  );
}

interface SlotProps {
  index: number;
  top: number;
  height: number;
  skimming: boolean;
  measure: (el: HTMLElement | null) => void;
  onFocus: () => void;
  children: ReactNode;
}

/**
 * The place of one row. Rows that appear while scrolling too fast to read stay an
 * empty outline until it slows down; rows that were already there are not touched.
 */
function Slot({ index, top, height, skimming, measure, onFocus, children }: SlotProps) {
  const [full, setFull] = useState(!skimming);
  if (!full && !skimming) setFull(true);
  return (
    <div
      ref={full ? measure : undefined}
      data-index={index}
      className="step-slot"
      style={{ transform: `translateY(${top}px)`, height: full ? undefined : height }}
      onFocus={onFocus}
    >
      {full ? children : <div className="outline" />}
    </div>
  );
}
