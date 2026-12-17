import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Step } from '../../core/model';
import { makeReel, SPEEDS, stepAt, suggestedSpeed, type Reel, type Speed } from '../../core/replay';

export interface Player {
  reel: Reel;
  /** The last step on screen, or null when the replay is off and all steps show. */
  index: number | null;
  playing: boolean;
  speed: Speed;
  toggle: () => void;
  seek: (index: number) => void;
  /** One step back or forward. */
  step: (by: number) => void;
  setSpeed: (speed: Speed) => void;
  /** Leave the replay and show all steps. */
  stop: () => void;
  /** Calls back with the position in milliseconds at 1x, on every frame while playing. */
  watch: (onTime: (time: number) => void) => () => void;
}

/** Plays a session like a video: a clock that decides which steps are on screen. */
export function usePlayer(steps: readonly Step[]): Player {
  const reel = useMemo(() => makeReel(steps), [steps]);
  const [index, setIndex] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [chosen, setSpeed] = useState<Speed | null>(null);
  const speed = chosen ?? suggestedSpeed(reel);
  // The clock moves on every frame, so it lives outside React. Only the bar follows it.
  const time = useRef(0);
  // The same as `index`, but never behind when keys come faster than React draws.
  const at = useRef<number | null>(null);
  const watchers = useRef(new Set<(time: number) => void>());

  const moveTo = useCallback((ms: number) => {
    time.current = ms;
    for (const w of watchers.current) w(ms);
  }, []);

  useEffect(() => {
    if (!playing) return;
    let before = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      // After the tab was hidden the browser reports one huge gap: do not jump ahead.
      const passed = Math.min(Math.max(0, now - before), 250);
      before = now;
      const next = Math.min(reel.length, time.current + passed * speed);
      moveTo(next);
      at.current = stepAt(reel, next);
      setIndex(at.current);
      if (next >= reel.length) setPlaying(false);
      else frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, reel, speed, moveTo]);

  const seek = useCallback(
    (to: number) => {
      if (reel.starts.length === 0) return;
      const i = Math.min(reel.starts.length - 1, Math.max(0, to));
      moveTo(reel.starts[i]!);
      at.current = i;
      setIndex(i);
    },
    [reel, moveTo],
  );

  const toggle = useCallback(() => {
    if (reel.starts.length === 0) return;
    if (playing) {
      setPlaying(false);
      return;
    }
    const over = at.current === null || at.current >= reel.starts.length - 1;
    if (over) seek(0);
    setPlaying(true);
  }, [playing, reel, seek]);

  const step = useCallback(
    (by: number) => {
      setPlaying(false);
      // From "all steps", back means the one before the last and forward means the start.
      const from = at.current;
      seek(from === null ? (by > 0 ? 0 : reel.starts.length - 2) : from + by);
    },
    [reel, seek],
  );

  const stop = useCallback(() => {
    setPlaying(false);
    at.current = null;
    setIndex(null);
    moveTo(0);
  }, [moveTo]);

  const watch = useCallback((onTime: (time: number) => void) => {
    const all = watchers.current;
    all.add(onTime);
    onTime(time.current);
    return () => void all.delete(onTime);
  }, []);

  return useMemo(
    () => ({ reel, index, playing, speed, toggle, seek, step, setSpeed, stop, watch }),
    [reel, index, playing, speed, toggle, seek, step, stop, watch],
  );
}

export { SPEEDS };
