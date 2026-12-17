import type { Step } from './model.js';

/** Timing of a replay. No UI in here. */

export const SPEEDS = [1, 2, 5, 10, 20] as const;
export type Speed = (typeof SPEEDS)[number];

/** Steps logged at the same moment still follow each other visibly. */
const SHORTEST_MS = 150;
/** Gaps up to here are played as they were... */
const AS_IS_MS = 1_000;
/** ...and no gap, not even a night, takes longer than this. */
const LONGEST_MS = 4_000;

/**
 * How long the replay waits at 1x for a gap that took `ms`. Longer gaps stay
 * longer, but a lunch break does not stop the replay.
 */
export function playedGap(ms: number): number {
  if (ms <= SHORTEST_MS) return SHORTEST_MS;
  if (ms <= AS_IS_MS) return ms;
  return Math.min(LONGEST_MS, AS_IS_MS + 850 * Math.log(ms / AS_IS_MS));
}

export interface Reel {
  /** When each step appears, in milliseconds at 1x. The first one is at 0. */
  starts: number[];
  /** The last step stays on screen for a moment before the replay is over. */
  length: number;
}

const TAIL_MS = 800;

export function makeReel(steps: readonly Step[]): Reel {
  const starts: number[] = [];
  let clock = 0;
  let last: number | null = null;
  for (const [i, s] of steps.entries()) {
    if (i > 0) clock += playedGap(s.ts !== null && last !== null ? s.ts - last : 0);
    starts.push(clock);
    // Logs can be out of order. Never go back in time.
    if (s.ts !== null) last = Math.max(last ?? s.ts, s.ts);
  }
  return { starts, length: starts.length ? clock + TAIL_MS : 0 };
}

/** The step on screen at `time`, or -1 when there are no steps. */
export function stepAt(reel: Reel, time: number): number {
  let low = 0;
  let high = reel.starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (reel.starts[mid]! <= time) low = mid;
    else high = mid - 1;
  }
  return high;
}

/** A replay people will sit through: the slowest speed that takes at most this long. */
const COMFORTABLE_MS = 75_000;
export const suggestedSpeed = (reel: Reel): Speed =>
  SPEEDS.find((s) => reel.length / s <= COMFORTABLE_MS) ?? SPEEDS.at(-1)!;

export type MarkKind = 'prompt' | 'error' | 'change' | 'step';

export function markOf(step: Step): MarkKind {
  if (step.kind === 'prompt') return 'prompt';
  if (step.kind === 'system') return step.level === 'error' ? 'error' : 'step';
  if (step.kind !== 'tool') return 'step';
  if (step.status === 'error') return 'error';
  return step.changes.length > 0 ? 'change' : 'step';
}
