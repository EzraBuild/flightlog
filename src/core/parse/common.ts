import {
  clip,
  emptyWarnings,
  type AgentKind,
  type Clipped,
  type ParseWarnings,
  type Session,
  type SessionMeta,
  type Step,
  type ToolStep,
  type Usage,
} from '../model.js';

/** A parser that is fed one log line at a time, so huge files never sit in memory. */
export interface LineParser {
  /**
   * Called with the first bytes of a line (decoded as latin1). Returning true
   * skips the line without decoding or parsing it. Optional fast path.
   */
  skipByPrefix?(prefix: string): boolean;
  push(line: string, lineNo: number): void;
  /**
   * The session as read so far. Changes nothing that later lines need, so
   * reading can go on; equal to what finish() would return now.
   */
  snapshot(): Session;
  /** Steps changed after they were added, since the last call. */
  takeTouched(): Set<Step>;
  finish(): Session;
}

/** A response with usage but nothing visible, and where it happened in the steps. */
export interface HiddenUsage {
  usage: Usage;
  ts: number | null;
  model: string | undefined;
  at: number;
  /** Names the response, for an id that stays the same while the log grows. */
  key: string;
}

/** Ids of records already shown elsewhere in the same session. */
export interface SeenRecords {
  uuids: Set<string>;
  messageIds: Set<string>;
  toolIds: Set<string>;
}

export const emptySeen = (): SeenRecords => ({
  uuids: new Set(),
  messageIds: new Set(),
  toolIds: new Set(),
});

export interface ParserOptions {
  /** Absolute path of the log file, stored in the session meta. */
  file: string;
  /** Session id to use when the log does not contain one (e.g. from the file name). */
  fallbackSessionId?: string;
  /** Project folder, for agents that keep it outside the log (Gemini CLI). */
  cwd?: string;
  /** Marks every step as coming from this subagent. */
  agentId?: string;
  /**
   * Records owned by the transcripts that started this one. Forked subagents
   * copy their parent's history; those copies are skipped, not counted twice.
   */
  inherited?: SeenRecords;
}

export function parseTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value !== 'string' || value === '') return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
export const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/** Stringify a tool input for display, clipped. */
export function clipJson(value: unknown): Clipped {
  if (value === undefined) return { text: '' };
  if (typeof value === 'string') return clip(value);
  try {
    return clip(JSON.stringify(value, null, 2));
  } catch {
    return { text: String(value) };
  }
}

/** First line of a text, shortened for titles. */
export function firstLine(text: string, max = 120): string {
  const line =
    text
      .trim()
      .split(/\r?\n/)
      .find((l) => l.trim() !== '') ?? '';
  const t = line.trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

/** Shared state and helpers used by every agent's parser. */
export class SessionBuilder {
  readonly steps: Step[] = [];
  readonly warnings: ParseWarnings = emptyWarnings();
  readonly meta: SessionMeta;
  private readonly toolsById = new Map<string, ToolStep>();
  private touched = new Set<Step>();
  private readonly cwdSet = new Set<string>();
  private readonly modelSet = new Set<string>();
  private seq = 0;

  constructor(
    agent: AgentKind,
    readonly opts: ParserOptions,
  ) {
    const sessionId = opts.fallbackSessionId ?? '';
    this.meta = {
      id: `${agent}:${sessionId}`,
      agent,
      sessionId,
      file: opts.file,
      cwd: null,
      cwds: [],
      gitBranch: null,
      title: '',
      titleSource: 'none',
      startedAt: null,
      endedAt: null,
      models: [],
      agentVersion: null,
      prLinks: [],
    };
  }

  nextId(prefix = 's'): string {
    return this.idOf(prefix, this.seq++);
  }

  private idOf(prefix: string, n: number | string): string {
    return `${this.opts.agentId ? this.opts.agentId + '.' : ''}${prefix}${n}`;
  }

  add<T extends Step>(step: T): T {
    if (this.opts.agentId) step.agentId = this.opts.agentId;
    this.steps.push(step);
    if (step.kind === 'tool') this.toolsById.set(step.toolId, step);
    return step;
  }

  /**
   * Add a step for a response with usage but nothing visible, so its tokens are
   * counted and shown. `at` is the position in `steps`; default is the end.
   */
  addHidden(
    usage: Usage,
    ts: number | null,
    model: string | undefined,
    at = this.steps.length,
  ): void {
    this.steps.splice(at, 0, this.hiddenStep({ usage, ts, model }, this.nextId('h')));
  }

  private hiddenStep({ usage, ts, model }: Omit<HiddenUsage, 'at' | 'key'>, id: string): Step {
    const step: Step = { kind: 'thinking', id, ts, text: { text: '' }, usage };
    step.hidden = true;
    if (model) step.model = model;
    if (this.opts.agentId) step.agentId = this.opts.agentId;
    return step;
  }

  /** A tool step, to change: its result has come. */
  tool(id: string): ToolStep | undefined {
    const step = this.toolsById.get(id);
    if (step) this.touched.add(step);
    return step;
  }

  /**
   * Note a step that is changed after it was added. Whoever keeps steps as JSON
   * (the live view) makes theirs again; all others never look.
   */
  touch(step: Step): void {
    this.touched.add(step);
  }

  /** Steps changed after they were added, since the last call. */
  takeTouched(): Set<Step> {
    const touched = this.touched;
    this.touched = new Set();
    return touched;
  }

  setSessionId(id: string | undefined): void {
    if (!id || this.meta.sessionId === id) return;
    if (!this.meta.sessionId || this.meta.sessionId === this.opts.fallbackSessionId) {
      this.meta.sessionId = id;
      this.meta.id = `${this.meta.agent}:${id}`;
    }
  }

  seeTime(ts: number | null): void {
    if (ts === null) return;
    if (this.meta.startedAt === null || ts < this.meta.startedAt) this.meta.startedAt = ts;
    if (this.meta.endedAt === null || ts > this.meta.endedAt) this.meta.endedAt = ts;
  }

  seeCwd(cwd: string | undefined): void {
    if (!cwd) return;
    if (this.meta.cwd === null) this.meta.cwd = cwd;
    if (!this.cwdSet.has(cwd)) {
      this.cwdSet.add(cwd);
      this.meta.cwds.push(cwd);
    }
  }

  seeModel(model: string | undefined): void {
    if (!model || model.startsWith('<')) return;
    if (!this.modelSet.has(model)) {
      this.modelSet.add(model);
      this.meta.models.push(model);
    }
  }

  setTitle(title: string, source: SessionMeta['titleSource']): void {
    const rank = { none: 0, prompt: 1, agent: 2, custom: 3 } as const;
    const t = title.trim();
    if (!t) return;
    if (rank[source] >= rank[this.meta.titleSource]) {
      // Prompts only set the title once (the first prompt wins).
      if (source === 'prompt' && this.meta.titleSource === 'prompt') return;
      this.meta.title = firstLine(t, 120);
      this.meta.titleSource = source;
    }
  }

  skip(type: string): void {
    this.warnings.skipped[type] = (this.warnings.skipped[type] ?? 0) + 1;
  }

  corrupt(lineNo: number): void {
    this.warnings.corruptLines++;
    if (this.warnings.corruptLineNumbers.length < 20) this.warnings.corruptLineNumbers.push(lineNo);
  }

  unknown(recordType: string, raw: string, ts: number | null): void {
    this.warnings.unknownRecords++;
    this.add({
      kind: 'unknown',
      id: this.nextId('u'),
      ts,
      recordType,
      preview: clip(raw, 2000),
    });
  }

  note(text: string): void {
    if (!this.warnings.notes.includes(text)) this.warnings.notes.push(text);
  }

  /** True once the session has a title and a start time: enough to list it. */
  get listable(): boolean {
    return this.meta.titleSource !== 'none' && this.meta.startedAt !== null;
  }

  /**
   * The session as read so far, without changing anything that later lines
   * need: copies where finish-time rules apply. `hidden` are added in this order.
   */
  snapshot(hidden: readonly HiddenUsage[] = []): Session {
    const steps = [...this.steps];
    for (const h of hidden) steps.splice(h.at, 0, this.hiddenStep(h, this.idOf('h-', h.key)));
    const m = this.meta;
    const meta = { ...m, cwds: [...m.cwds], models: [...m.models], prLinks: [...m.prLinks] };
    if (meta.titleSource === 'none') {
      // Sessions with only slash commands (e.g. "/model opus") still get a name.
      const first = steps.find((s) => s.kind === 'prompt');
      if (first && first.kind === 'prompt' && first.text.text.trim()) {
        meta.title = firstLine(first.text.text, 120);
        meta.titleSource = 'prompt';
      } else meta.title = 'Untitled session';
    }
    // Tool calls that never got a result: still running, or the agent stopped.
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]!;
      if (step.kind === 'tool' && step.status === 'pending' && step.ts !== null) {
        const last = meta.endedAt;
        if (last !== null && last - step.ts > 0) steps[i] = { ...step, status: 'interrupted' };
      }
    }
    const w = this.warnings;
    const warnings: ParseWarnings = {
      ...w,
      corruptLineNumbers: [...w.corruptLineNumbers],
      skipped: { ...w.skipped },
      notes: [...w.notes],
    };
    return { meta, steps, warnings };
  }

  /** The session once every line is read. */
  finish(hidden: readonly HiddenUsage[] = []): Session {
    return this.snapshot(hidden);
  }
}

/** Remove harness-injected wrappers that are not the user's own words. */
export function stripInjected(text: string): string {
  return text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<ide_[a-z_]+>[\s\S]*?<\/ide_[a-z_]+>/g, '')
    .trim();
}
