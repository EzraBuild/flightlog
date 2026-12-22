import type { AgentKind, Step } from './model.js';
import { commandOf, labelOf } from './describe.js';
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
  kind: SearchKind | 'deep',
  cwd: string | null = null,
): { hits: SearchHit[]; more: number } {
  const hits: SearchHit[] = [];
  let more = 0;
  for (const step of steps) {
    const texts = kind === 'deep' ? deepTexts(step) : searchedTexts(step, kind);
    for (const text of texts) {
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

/**
 * What search keeps of one step, so the fast kinds of search never read a log.
 * Short keys: there are tens of thousands of these.
 */
export interface IndexedStep {
  /** Step id. Steps of subagents start with the subagent's id and a dot. */
  s: string;
  t: number | null;
  /** Label, such as "Run" or "Prompt". */
  l: string;
  f?: 1;
  /** Prompt, agent message, command and title text. */
  p?: string;
  m?: string;
  c?: string;
  ti?: string;
  /** Changed files. */
  x?: string[];
}

export interface SearchText {
  version: 1;
  /** The log's fingerprint when this was made. */
  print: string;
  cwd: string | null;
  title: string;
  steps: IndexedStep[];
}

const CAP = { text: 8_000, command: 2_000, title: 300 };
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/** The searchable parts of steps, for the search index. */
export function indexSteps(steps: readonly Step[]): IndexedStep[] {
  const out: IndexedStep[] = [];
  for (const step of steps) {
    if (step.kind === 'thinking' || step.kind === 'unknown') continue;
    const e: IndexedStep = { s: step.id, t: step.ts, l: labelOf(step) };
    if (step.kind === 'prompt') e.p = cut(step.text.text, CAP.text);
    else if (step.kind === 'message') e.m = cut(step.text.text, CAP.text);
    else if (step.kind === 'system') e.ti = cut(step.text.text, CAP.title);
    else {
      if (step.status === 'error') e.f = 1;
      if (step.category === 'bash') e.c = cut(commandOf(step), CAP.command);
      else e.ti = cut(step.title, CAP.title);
      if (step.changes.length) e.x = step.changes.map((c) => c.path);
    }
    out.push(e);
  }
  return out;
}

/** The texts of an indexed step that a kind of search looks at. */
function* indexedTexts(e: IndexedStep, kind: SearchKind): Generator<string> {
  if (e.p !== undefined && (kind === 'all' || kind === 'prompts')) yield e.p;
  if (e.m !== undefined && (kind === 'all' || kind === 'messages')) yield e.m;
  if (e.c !== undefined && (kind === 'all' || kind === 'commands')) yield e.c;
  if (e.x && (kind === 'all' || kind === 'files')) yield* e.x;
  if (e.ti !== undefined && kind === 'all') yield e.ti;
}

/** Matches among indexed steps, like findInSteps does for parsed ones. */
export function findInIndex(
  steps: readonly IndexedStep[],
  pattern: RegExp,
  kind: SearchKind,
  cwd: string | null,
): { hits: SearchHit[]; more: number } {
  const hits: SearchHit[] = [];
  let more = 0;
  for (const e of steps) {
    for (const text of indexedTexts(e, kind)) {
      if (text.search(pattern) === -1) continue;
      if (hits.length < HITS_PER_SESSION) {
        const isPath = e.x?.includes(text) ?? false;
        hits.push({
          stepId: e.s,
          ts: e.t,
          label: e.l,
          text: isPath ? relativeTo(text, cwd) : snippet(text, pattern),
          failed: e.f === 1,
        });
      } else more++;
      break;
    }
  }
  return { hits, more };
}

/** Command output, inputs and diff text: what "Everything" still reads from the logs. */
export function* deepTexts(step: Step): Generator<string> {
  if (step.kind !== 'tool') return;
  yield step.input.text;
  if (step.output) yield step.output.text;
  for (const c of step.changes) for (const h of c.hunks) yield h.lines.join('\n');
}

/** Results for one session from the index and from its log, without a step twice. */
export function mergeHits(a: SessionHits, b: SessionHits): SessionHits {
  const seen = new Set(a.hits.map((h) => h.stepId));
  const extra = b.hits.filter((h) => !seen.has(h.stepId));
  const room = HITS_PER_SESSION - a.hits.length;
  const kept = extra.slice(0, Math.max(0, room));
  return {
    ...a,
    hits: [...a.hits, ...kept].sort((x, y) => (x.ts ?? 0) - (y.ts ?? 0)),
    more: a.more + b.more + extra.length - kept.length,
  };
}
