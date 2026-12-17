import type { Step } from '../../core/model';

/** Lines of output or diff shown before a step is expanded. */
export const PREVIEW_LINES = 12;

const HEAD = 45;
const LINE = 20;
const TEXT_LINE = 24;
const CHARS_PER_LINE = 95;

/**
 * Row height before it is measured. A good guess keeps the scrollbar from
 * jumping as rows are measured; it does not need to be exact.
 */
export function estimateHeight(step: Step): number {
  if (step.kind === 'tool') {
    const diff = step.changes.reduce(
      (n, c) => n + c.hunks.reduce((m, h) => m + h.lines.length, 0),
      0,
    );
    const lines =
      diff || (step.output?.text ? step.output.text.split('\n', PREVIEW_LINES).length : 0);
    return HEAD + (lines ? Math.min(lines, PREVIEW_LINES) * LINE + 12 : 0);
  }
  if (step.kind === 'unknown') return HEAD + LINE + 12;
  return HEAD + Math.max(1, Math.ceil(step.text.text.length / CHARS_PER_LINE)) * TEXT_LINE;
}
