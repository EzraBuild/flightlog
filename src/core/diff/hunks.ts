import { parsePatch, structuredPatch } from 'diff';
import type { FileChange, FileOp, Hunk } from '../model.js';

/** Inputs above this size are not diffed line by line (stats only). */
export const MAX_DIFF_CHARS = 4_000_000;
/** Diff lines kept per file change; counts stay exact beyond it. */
export const MAX_HUNK_LINES = 3_000;
/** Give up on a single diff after this long. */
const DIFF_TIMEOUT_MS = 1_500;

export const looksBinary = (s: string): boolean => s.includes('\u0000');

/** Count added and removed lines. Ignores "\ No newline at end of file" markers. */
export function countHunks(hunks: Hunk[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const h of hunks) {
    for (const l of h.lines) {
      const c = l.charCodeAt(0);
      if (c === 43 /* + */) added++;
      else if (c === 45 /* - */) removed++;
    }
  }
  return { added, removed };
}

/** Drop hunk lines beyond MAX_HUNK_LINES so huge diffs don't fill memory. */
export function capHunks(hunks: Hunk[]): { hunks: Hunk[]; truncated: boolean } {
  let total = 0;
  const out: Hunk[] = [];
  for (const h of hunks) {
    if (total + h.lines.length > MAX_HUNK_LINES) {
      const room = MAX_HUNK_LINES - total;
      if (room > 0) out.push({ ...h, lines: h.lines.slice(0, room) });
      return { hunks: out, truncated: true };
    }
    total += h.lines.length;
    out.push(h);
  }
  return { hunks: out, truncated: false };
}

const lineCount = (s: string): number => {
  if (s === '') return 0;
  let n = 1;
  for (let i = s.indexOf('\n'); i !== -1; i = s.indexOf('\n', i + 1)) n++;
  return s.endsWith('\n') ? n - 1 : n;
};

const cleanLines = (lines: string[]) =>
  lines.filter((l) => !l.startsWith('\\')).map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));

/** Build a FileChange from hunks, applying caps and counting lines. */
export function changeFromHunks(
  path: string,
  op: FileOp,
  hunks: Hunk[],
  source: FileChange['source'],
  extra: Partial<FileChange> = {},
): FileChange {
  const clean = hunks.map((h) => ({ ...h, lines: cleanLines(h.lines) }));
  const { added, removed } = countHunks(clean);
  const capped = capHunks(clean);
  return {
    path,
    op,
    added,
    removed,
    hunks: capped.hunks,
    source,
    ...(capped.truncated ? { truncated: true } : {}),
    ...extra,
  };
}

/** Diff two texts into a FileChange. Binary or huge texts give stats only. */
export function diffTexts(
  path: string,
  op: FileOp,
  oldText: string,
  newText: string,
  source: FileChange['source'] = 'computed',
): FileChange {
  if (looksBinary(oldText) || looksBinary(newText)) {
    return { path, op, added: 0, removed: 0, hunks: [], source, statsOnly: true };
  }
  if (oldText === '' && op !== 'modify') {
    // Pure creation: every line is added. Skip the diff algorithm entirely.
    const lines = newText === '' ? [] : newText.replace(/\r?\n$/, '').split(/\r?\n/);
    const hunk: Hunk = {
      oldStart: 0,
      oldLines: 0,
      newStart: 1,
      newLines: lines.length,
      lines: lines.map((l) => '+' + l),
    };
    return changeFromHunks(path, op, lines.length ? [hunk] : [], source);
  }
  const approx = (): FileChange => ({
    path,
    op,
    added: lineCount(newText),
    removed: lineCount(oldText),
    hunks: [],
    source,
    statsOnly: true,
    approx: true,
  });
  if (oldText.length + newText.length > MAX_DIFF_CHARS) return approx();
  const patch = structuredPatch('a', 'b', oldText, newText, undefined, undefined, {
    context: 3,
    stripTrailingCr: true,
    timeout: DIFF_TIMEOUT_MS,
  });
  if (!patch) return approx();
  return changeFromHunks(path, op, patch.hunks, source);
}

/** Parse a unified diff for one file (e.g. Gemini's fileDiff) into hunks. */
export function parseUnified(text: string): Hunk[] {
  try {
    return parsePatch(text).flatMap((p) => p.hunks);
  } catch {
    return [];
  }
}

/** Apply a string replacement like Claude Code's Edit tool. Returns null if `oldStr` is absent. */
export function applyReplace(
  text: string,
  oldStr: string,
  newStr: string,
  all: boolean,
): string | null {
  if (oldStr === '') return null;
  if (!text.includes(oldStr)) return null;
  return all ? text.split(oldStr).join(newStr) : text.replace(oldStr, () => newStr);
}
