/**
 * The normalized session model. Every agent's log is parsed into this shape.
 * Platform-free: used by the CLI, the server and the viewer.
 */

export type AgentKind = 'claude-code' | 'codex' | 'gemini';

export const AGENT_LABEL: Record<AgentKind, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
};

/** Token usage for one model response, split the way pricing needs it. */
export interface Usage {
  /** Input tokens that were not read from cache. */
  input: number;
  output: number;
  cacheRead: number;
  /** Cache writes with a 5-minute TTL (Claude) or unspecified TTL. */
  cacheWrite5m: number;
  cacheWrite1h: number;
  /** Reasoning/thinking tokens, already included in `output`. Informational. */
  reasoning: number;
  /** Estimated cost at API list prices, without the `unpriced` tokens. */
  costUsd: number;
  /** Tokens of models whose price is not known. */
  unpriced: number;
}

export const emptyUsage = (): Usage => ({
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite5m: 0,
  cacheWrite1h: 0,
  reasoning: 0,
  costUsd: 0,
  unpriced: 0,
});

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite5m: a.cacheWrite5m + b.cacheWrite5m,
    cacheWrite1h: a.cacheWrite1h + b.cacheWrite1h,
    reasoning: a.reasoning + b.reasoning,
    costUsd: a.costUsd + b.costUsd,
    unpriced: a.unpriced + b.unpriced,
  };
}

export const totalTokens = (u: Usage): number =>
  u.input + u.output + u.cacheRead + u.cacheWrite5m + u.cacheWrite1h;

/** One hunk of a unified diff. `lines` are prefixed with ' ', '+' or '-'. */
export interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

export type FileOp = 'create' | 'modify' | 'delete' | 'rename';

/** A change to one file made by one step. */
export interface FileChange {
  path: string;
  /** Previous path, for renames. */
  oldPath?: string;
  op: FileOp;
  added: number;
  removed: number;
  hunks: Hunk[];
  /** True when content is binary or too large: stats only, no hunks. */
  statsOnly?: boolean;
  /** Hunks were cut to keep memory bounded; counts are still complete. */
  truncated?: boolean;
  /** The contents were left out of an export on purpose; counts are still complete. */
  hidden?: boolean;
  /** Counts are estimates (diff gave up on a huge file). */
  approx?: boolean;
  /** Line numbers are unknown (patch formats without them); starts are 0. */
  noLineNumbers?: boolean;
  /** Where the diff came from, for transparency in the UI. */
  source: 'patch' | 'computed' | 'reported' | 'snapshot';
}

export type ToolCategory =
  'bash' | 'edit' | 'write' | 'read' | 'search' | 'web' | 'mcp' | 'agent' | 'todo' | 'other';

/** `declined`: the call never ran (see `DeclinedBy`). It is not an error. */
export type ToolStatus = 'ok' | 'error' | 'declined' | 'interrupted' | 'pending';

/**
 * What kept a tool call from running: the person said no, auto mode blocked it,
 * auto mode could not check it, a permission rule denied it, or something else.
 */
export type DeclinedBy = 'person' | 'auto-mode' | 'auto-mode-unavailable' | 'rule' | 'other';

/** Text that may have been cut to keep memory bounded. */
export interface Clipped {
  text: string;
  /** Original length in characters, when the text was cut. */
  fullLength?: number;
}

interface StepBase {
  /** Stable within a session. */
  id: string;
  /** Epoch milliseconds, or null when the log has no timestamp. */
  ts: number | null;
  /** Set on steps from a subagent transcript. */
  agentId?: string;
  /** Model that produced this step, for agent output. */
  model?: string;
  /** Usage of the model response this step started. */
  usage?: Usage;
}

export interface PromptStep extends StepBase {
  kind: 'prompt';
  text: Clipped;
  images: number;
  /** A slash command such as /model, when the prompt was one. */
  command?: string;
}

export interface MessageStep extends StepBase {
  kind: 'message';
  text: Clipped;
}

export interface ThinkingStep extends StepBase {
  kind: 'thinking';
  text: Clipped;
  /** The log has no text for this thinking, only its token usage. */
  hidden?: boolean;
}

export interface ToolStep extends StepBase {
  kind: 'tool';
  toolId: string;
  /** Tool name as the agent recorded it, e.g. `Bash`, `apply_patch`. */
  name: string;
  category: ToolCategory;
  /** One-line summary: the command, the file path, the query. */
  title: string;
  /** The tool input, clipped. JSON text for structured inputs. */
  input: Clipped;
  output?: Clipped;
  status: ToolStatus;
  /** Set when `status` is `declined`. */
  declinedBy?: DeclinedBy;
  exitCode?: number;
  durationMs?: number;
  /** Files changed by this step (edits, patches, commands with known diffs). */
  changes: FileChange[];
  /** Files read or searched, for the file tree. */
  readPaths?: string[];
  /** The subagent started by this tool call. */
  subagent?: SubagentRun;
}

export interface SubagentRun {
  agentId: string;
  label: string;
  agentType?: string;
  steps: Step[];
  /**
   * How the transcript was matched to this step: the tool result named it, its
   * metadata named the tool call, or nothing did and it is placed by start time.
   */
  link: 'result' | 'meta' | 'unmatched';
  /** Its steps have not been read yet; load them when the run is expanded. */
  unloaded?: boolean;
}

export type SystemLevel = 'info' | 'warning' | 'error';

export interface SystemStep extends StepBase {
  kind: 'system';
  subtype: string;
  level: SystemLevel;
  text: Clipped;
}

/** A record we could not interpret. Shown as a card, never a crash. */
export interface UnknownStep extends StepBase {
  kind: 'unknown';
  recordType: string;
  preview: Clipped;
}

export type Step = PromptStep | MessageStep | ThinkingStep | ToolStep | SystemStep | UnknownStep;

export type StepKind = Step['kind'];

export interface ParseWarnings {
  /** Lines that were not valid JSON. */
  corruptLines: number;
  /** First few corrupt line numbers, for the UI. */
  corruptLineNumbers: number[];
  /** Conversation records whose type we do not know (shown as unknown steps). */
  unknownRecords: number;
  /** Metadata records skipped on purpose, by type. */
  skipped: Record<string, number>;
  /** Tool results that never matched a tool call. */
  orphanResults: number;
  /** Format version seen in the log, if any. */
  formatVersion?: string;
  /** Free-form notes, e.g. "subagent transcript missing". */
  notes: string[];
}

export const emptyWarnings = (): ParseWarnings => ({
  corruptLines: 0,
  corruptLineNumbers: [],
  unknownRecords: 0,
  skipped: {},
  orphanResults: 0,
  notes: [],
});

export interface SessionMeta {
  /** Globally unique: `${agent}:${sessionId}`. */
  id: string;
  agent: AgentKind;
  sessionId: string;
  /** Absolute path of the log file. */
  file: string;
  /** Working directory the agent ran in. */
  cwd: string | null;
  /** All working directories seen (sessions can span several repos). */
  cwds: string[];
  gitBranch: string | null;
  title: string;
  /** Where the title came from. */
  titleSource: 'custom' | 'agent' | 'prompt' | 'none';
  startedAt: number | null;
  endedAt: number | null;
  models: string[];
  agentVersion: string | null;
  /** Cost the agent itself recorded (Claude Code `cost-state`), when present. */
  recordedCostUsd?: number;
  /** Pull request links the agent recorded. */
  prLinks: string[];
}

export interface Session {
  meta: SessionMeta;
  steps: Step[];
  warnings: ParseWarnings;
}

/** Cap for stored text per step. Longer text is clipped; the UI says so. */
export const TEXT_CAP = 64 * 1024;

export function clip(text: string, cap = TEXT_CAP): Clipped {
  if (text.length <= cap) return { text };
  return { text: text.slice(0, cap), fullLength: text.length };
}
