import type { AgentKind, Step } from './model.js';
import { labelOf } from './describe.js';
import { commandOf } from './describe.js';
import { relativeTo } from './paths.js';

/** Search across sessions: what is searched and what a result looks like. No UI in here. */

export const SEARCH_KINDS = {
  all: 'Everything',
  files: 'Files changed',
  commands: 'Commands',
  prompts: 'Prompts',
  messages: 'Agent messages',
} as const;
export type SearchKind = keyof typeof SEARCH_KINDS;

export interface SearchHit {
  stepId: string;
  ts: number | null;
  label: string;
  /** The matching text, cut down to the part around the match, on one line. */
  text: string;
  failed: boolean;
}

export interface SessionHits {
  key: string;
  agent: AgentKind;
  title: string;
  /** Project folder, shown from the home folder: `~/app`. */
  cwd: string | null;
  endedAt: number | null;
  hits: SearchHit[];
  /** Matches in this session beyond the ones listed. */
  more: number;
}

export type SearchEvent =
  | ({ type: 'session' } & SessionHits)
  | { type: 'progress'; done: number; total: number }
  | { type: 'done'; sessions: number; hits: number; ms: number };

/** Matches listed per session; the rest is only counted. */
export const HITS_PER_SESSION = 5;

/** The texts of a step that a kind of search looks at. */
export function* searchedTexts(step: Step, kind: SearchKind): Generator<string> {
  switch (step.kind) {
    case 'prompt':
      if (kind === 'all' || kind === 'prompts') yield step.text.text;
      return;
    case 'message':
      if (kind === 'all' || kind === 'messages') yield step.text.text;
      return;
    case 'tool':
      if (kind === 'files') {
        for (const c of step.changes) yield c.path;
        return;
      }
      if (kind === 'commands') {
        if (step.category === 'bash') yield commandOf(step);
        return;
      }
      if (kind !== 'all') return;
      yield step.title;
      yield step.input.text;
      if (step.output) yield step.output.text;
      for (const c of step.changes) {
        yield c.path;
        for (const h of c.hunks) yield h.lines.join('\n');
      }
      return;
    default:
      if (kind === 'all' && step.kind !== 'unknown') yield step.text.text;
  }
}

const AROUND = 70;

/** The match with some text on each side, on one line. */
export function snippet(text: string, pattern: RegExp): string {
  const at = text.search(pattern);
  if (at === -1) return '';
  const start = Math.max(0, at - AROUND);
  const end = Math.min(text.length, at + AROUND * 2);
  const flat = text.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${flat}${end < text.length ? '…' : ''}`;
}

/** Steps of a session that match, in order. Subagents are not searched. */
export function findInSteps(
  steps: readonly Step[],
  pattern: RegExp,
  kind: SearchKind,
  cwd: string | null = null,
): { hits: SearchHit[]; more: number } {
  const hits: SearchHit[] = [];
  let more = 0;
  for (const step of steps) {
    for (const text of searchedTexts(step, kind)) {
      if (text.search(pattern) === -1) continue;
      if (hits.length < HITS_PER_SESSION) {
        hits.push({
          stepId: step.id,
          ts: step.ts,
          label: labelOf(step),
          // A file is shown from its project, like everywhere else.
          text: kind === 'files' ? relativeTo(text, cwd) : snippet(text, pattern),
          failed: step.kind === 'tool' && step.status === 'error',
        });
      } else more++;
      break;
    }
  }
  return { hits, more };
}
