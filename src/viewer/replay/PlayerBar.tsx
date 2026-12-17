import { memo, useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { labelOf } from '../../core/describe';
import { formatClock, formatCount, formatDuration } from '../../core/format';
import type { Step } from '../../core/model';
import { markOf, stepAt, type MarkKind, type Reel } from '../../core/replay';
import { BackwardIcon, CloseIcon, ForwardIcon, PauseIcon, PlayIcon } from '../ui/icons';
import { SPEEDS, type Player } from './usePlayer';
import './player.css';

/** Play, step, seek and speed. Stays at the bottom of the window. */
export function PlayerBar({ player, steps }: { player: Player; steps: readonly Step[] }) {
  const { reel, index, playing, speed } = player;
  const count = steps.length;
  const ended = index !== null && index >= count - 1 && !playing;
  const at = index === null ? null : steps[index]!;
  return (
    <section className="player rule" aria-label="Replay">
      <div className="player-buttons">
        <button
          type="button"
          className="play"
          aria-label={playing ? 'Pause' : 'Play'}
          title={playing ? 'Pause (space)' : 'Play (space)'}
          onClick={player.toggle}
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Previous step"
          title="Previous step (left arrow)"
          disabled={index === 0}
          onClick={() => player.step(-1)}
        >
          <BackwardIcon />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Next step"
          title="Next step (right arrow)"
          disabled={ended}
          onClick={() => player.step(1)}
        >
          <ForwardIcon />
        </button>
      </div>
      <SeekBar player={player} steps={steps} />
      <p className="player-where num">
        {index === null ? (
          <span className="dim">
            {formatDuration(reel.length / speed)} at {speed}x
          </span>
        ) : (
          <>
            {formatCount(index + 1)}
            <span className="dim"> / {formatCount(count)}</span>
            {at?.ts != null && <span className="dim clock">{formatClock(at.ts)}</span>}
          </>
        )}
      </p>
      <div className="choice speeds" role="group" aria-label="Speed">
        {SPEEDS.map((s, i) => (
          <button
            key={s}
            type="button"
            className="num"
            aria-pressed={s === speed}
            aria-label={`${s} times speed`}
            title={`Key ${i + 1}`}
            onClick={() => player.setSpeed(s)}
          >
            {s}
            <span className="times">x</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        className="icon-button player-stop"
        aria-label="Leave the replay"
        title="Leave the replay and show all steps (Escape)"
        disabled={index === null}
        onClick={player.stop}
      >
        <CloseIcon />
      </button>
    </section>
  );
}

function SeekBar({ player, steps }: { player: Player; steps: readonly Step[] }) {
  const { reel, index, seek, watch } = player;
  const track = useRef<HTMLDivElement>(null);
  useEffect(
    () =>
      watch((time) =>
        track.current?.style.setProperty('--at', String(reel.length ? time / reel.length : 0)),
      ),
    [watch, reel],
  );
  const step = index === null ? undefined : steps[index];
  const spoken =
    index === null
      ? 'All steps are shown'
      : `Step ${index + 1} of ${steps.length}, ${labelOf(step!)}${step!.ts === null ? '' : `, ${formatClock(step!.ts)}`}`;
  return (
    <div ref={track} className="seek" data-on={index !== null || undefined}>
      <Marks reel={reel} steps={steps} />
      <span className="playhead" />
      <input
        type="range"
        min={0}
        max={Math.max(1, reel.length)}
        step="any"
        // The bar itself shows the exact time. This is the step it is at.
        value={index === null ? 0 : (reel.starts[index] ?? 0)}
        aria-label="Position"
        aria-valuetext={spoken}
        onChange={(e) => seek(stepAt(reel, Number(e.target.value)))}
        onKeyDown={(e) => {
          // One step per key press instead of one hundredth of the session.
          const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
          const page = { PageDown: -20, PageUp: 20 }[e.key];
          const to =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? steps.length - 1
                : (index ?? 0) + (by ?? page ?? 0);
          if (by === undefined && page === undefined && e.key !== 'Home' && e.key !== 'End') return;
          e.preventDefault();
          e.stopPropagation();
          seek(to);
        }}
      />
    </div>
  );
}

const WIDTH = 600;
const HEIGHT: Record<MarkKind, number> = { step: 5, change: 11, error: 15, prompt: 19 };
const ORDER: MarkKind[] = ['step', 'change', 'error', 'prompt'];

/** Where prompts, changes and errors are. At most one mark per column, however long the session. */
const Marks = memo(function Marks({ reel, steps }: { reel: Reel; steps: readonly Step[] }) {
  const paths = useMemo(() => {
    const columns = new Map<number, MarkKind>();
    for (const [i, s] of steps.entries()) {
      const x = Math.round((reel.starts[i]! / Math.max(1, reel.length)) * WIDTH);
      const kind = markOf(s);
      const known = columns.get(x);
      if (!known || ORDER.indexOf(kind) > ORDER.indexOf(known)) columns.set(x, kind);
    }
    const out = new Map<MarkKind, string>();
    for (const [x, kind] of columns) {
      out.set(kind, `${out.get(kind) ?? ''}M${x} 20v-${HEIGHT[kind]}`);
    }
    return out;
  }, [reel, steps]);
  return (
    <svg
      className="marks"
      viewBox={`0 0 ${WIDTH} 20`}
      preserveAspectRatio="none"
      aria-hidden="true"
      style={{ '--count': steps.length } as CSSProperties}
    >
      {ORDER.map((kind) => (
        <path
          key={kind}
          data-kind={kind}
          d={paths.get(kind) ?? ''}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
});
