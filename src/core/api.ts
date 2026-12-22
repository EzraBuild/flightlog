import type { AgentKind, ParseWarnings, Session, SessionMeta, Step } from './model.js';
import type { Stats } from './stats.js';

/** What the local server sends to the viewer. */

/**
 * - ready: totals match the file on disk
 * - stale: totals are from an earlier read; a new one follows
 * - pending: title and dates only; totals are being read
 * - error: the session could not be read
 */
export type EntryState = 'ready' | 'stale' | 'pending' | 'error';

export interface RowTotals {
  /** Time the agent was working, without idle gaps. */
  activeMs: number;
  tokens: number;
  /** Estimated cost at API list prices, without the `unpriced` tokens. */
  costUsd: number;
  /** Tokens of models whose price is not known. */
  unpriced: number;
  files: number;
  added: number;
  removed: number;
  commands: number;
  commandsFailed: number;
  /** Failed tool calls (commands included) plus error events. */
  errors: number;
  subagents: number;
}

export interface SessionRow {
  /** Identifies the session in addresses. Does not reveal the file path. */
  key: string;
  agent: AgentKind;
  state: EntryState;
  error?: string;
  title: string;
  cwd: string | null;
  branch: string | null;
  startedAt: number | null;
  endedAt: number | null;
  models: string[];
  /** Null until the log has been read in full. */
  totals: RowTotals | null;
  /** Lines of the log that were not valid JSON. */
  corruptLines: number;
}

/** Where one agent keeps its logs, for the empty state and error messages. */
export interface LogSource {
  agent: AgentKind;
  dir: string;
  found: boolean;
  problem?: string;
}

export interface SessionList {
  revision: number;
  sessions: SessionRow[];
  sources: LogSource[];
  /** How far the current read is, or null when nothing is being read. */
  reading: { done: number; total: number } | null;
  /** Why the list could not be cached, when that failed. */
  cacheError: string | null;
  cacheDir: string;
  /** The user's home folder, to show paths as `~/...`. */
  home: string;
}

/** What is known about a subagent before its steps are loaded. */
export interface AgentInfo {
  /** The subagent that started it, or null for the main session. */
  parent: string | null;
  /** Its own totals, or null until the session has been read in full. */
  stats: Stats | null;
  /** Changes whenever its transcript does. Absent in exports. */
  print?: string;
}

/** One session, opened. Steps of subagents are loaded when they are expanded. */
export interface SessionDetail {
  key: string;
  session: Session;
  agents: Record<string, AgentInfo>;
  /** The user's home folder, to show paths as `~/...`. */
  home: string;
  /** Changes whenever the log does. Send it back to ask whether there is anything new. */
  print?: string;
}

export interface SubagentDetail {
  steps: Step[];
}

/**
 * What changed since the version the page has, sent instead of the whole session
 * while the agent works: steps from `from` on are new or different.
 */
export interface SessionChange extends Omit<SessionDetail, 'session'> {
  change: {
    meta: SessionMeta;
    warnings: ParseWarnings;
    from: number;
    steps: Step[];
    /** Number of steps with the change applied. */
    total: number;
  };
}

export const isChange = (body: SessionDetail | SessionChange): body is SessionChange =>
  'change' in body;

/** The session with a change applied, or null when the change does not fit it. */
export function applyChange(detail: SessionDetail, body: SessionChange): SessionDetail | null {
  const { change, ...rest } = body;
  const { from, steps, total, meta, warnings } = change;
  if (from > detail.session.steps.length || from + steps.length !== total) return null;
  const kept = detail.session.steps.slice(0, from);
  return { ...rest, session: { meta, warnings, steps: kept.concat(steps) } };
}
