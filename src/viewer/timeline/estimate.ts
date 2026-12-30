import type { Step } from '../../core/model';
import type { Row } from './rows';

/** Lines shown before a step is opened. Keeps rows cheap to draw and the timeline easy to scan. */
export const DIFF_PREVIEW = 12;
export const OUTPUT_PREVIEW = 8;
export const TEXT_PREVIEW = { lines: 24, chars: 2_400 };
/** Lines added by each "Show more" of an open step. */
export const PAGE_LINES = 400;

const HEAD = 37;
const LINE = 20;
const CODE_FRAME = 18;
const TEXT_LINE = 24;
const CHARS_PER_LINE = 105;
const PAUSE = 41;

const textHeight = (text: string): number => {
  const lines = text.slice(0, TEXT_PREVIEW.chars).split('\n', TEXT_PREVIEW.lines);
  return lines.reduce((n, l) => n + Math.max(1, Math.ceil(l.length / CHARS_PER_LINE)), 0);
};

function bodyHeight(step: Step): number {
  if (step.kind === 'prompt' || step.kind === 'message') {
    return textHeight(step.text.text) * TEXT_LINE + 14;
  }
  if (step.kind !== 'tool') return 0;
  if (step.changes.length) {
    return step.changes.reduce((n, c) => {
      const lines = c.hunks.reduce((m, h) => m + h.lines.length, 0);
      return n + CODE_FRAME + Math.min(lines + 1, DIFF_PREVIEW + 2) * LINE;
    }, 0);
  }
  if (step.category !== 'bash' && step.status !== 'error' && step.status !== 'declined') return 0;
  const lines = step.output?.text.split('\n', OUTPUT_PREVIEW + 1).length ?? 0;
  return lines ? CODE_FRAME + Math.min(lines, OUTPUT_PREVIEW + 1) * LINE : 0;
}

/** The list asks for every row below the window again each time one is measured. */
const known = new WeakMap<Step, number>();

/**
 * Row height before it is measured. A good guess keeps the scrollbar from
 * jumping as rows are measured; it does not need to be exact.
 */
export function estimateHeight({ step, pauseMs }: Row): number {
  let height = known.get(step);
  if (height === undefined) {
    height = HEAD + bodyHeight(step);
    known.set(step, height);
  }
  return height + (pauseMs ? PAUSE : 0);
}
