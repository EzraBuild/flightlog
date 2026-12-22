import { z } from 'zod';
import {
  addUsage,
  clip,
  emptyUsage,
  type Session,
  type Step,
  type ToolStep,
  type Usage,
} from '../model.js';
import {
  clipJson,
  isRecord,
  num,
  parseTimestamp,
  SessionBuilder,
  str,
  stripInjected,
  type LineParser,
  type ParserOptions,
} from './common.js';
import { parseApplyPatch } from '../diff/extract.js';
import { priced } from '../pricing.js';
import { codexToolInfo, commandText } from './tools.js';

/**
 * Codex CLI rollout parser.
 * Format: ~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<uuid>.jsonl, one
 * `{timestamp, type, payload}` record per line. `response_item` records are
 * what the model saw and said; `event_msg` records are UI events (some repeat
 * response items). Very old rollouts have no envelope: the first line is the
 * session header and later lines are bare response items.
 */

const Envelope = z.object({
  timestamp: z.string().optional(),
  type: z.string(),
  payload: z.unknown().optional(),
});

const ContentItem = z.object({ type: z.string(), text: z.string().optional() }).loose();
const MessageItem = z.object({
  type: z.literal('message'),
  role: z.string(),
  content: z.array(ContentItem).optional(),
});

const TokenUsage = z.object({
  input_tokens: z.number().optional(),
  cached_input_tokens: z.number().optional(),
  output_tokens: z.number().optional(),
  reasoning_output_tokens: z.number().optional(),
  total_tokens: z.number().optional(),
});
type TokenUsage = z.infer<typeof TokenUsage>;

/** Harness-injected user messages that are not the user's own words. */
const INJECTED_USER = [
  /^<environment_context>/,
  /^<user_instructions>/,
  /^<permissions instructions>/,
  /^<collaboration_mode>/,
  /^<turn_aborted>/,
  /^<subagent_notification>/,
  /^<skill>/,
  /^# AGENTS\.md instructions/,
  /^<INSTRUCTIONS>/,
];

/** event_msg types that repeat response items or carry no user-facing information. */
const SILENT_EVENTS = new Set([
  'agent_message',
  'agent_message_delta',
  'agent_reasoning',
  'agent_reasoning_delta',
  'agent_reasoning_raw_content',
  'agent_reasoning_section_break',
  'task_started',
  'task_complete',
  'exec_command_begin',
  'exec_command_output_delta',
  'patch_apply_begin',
  'mcp_tool_call_begin',
  'mcp_tool_call_end',
  'web_search_begin',
  'web_search_end',
  'background_event',
  'plan_update',
  'turn_diff',
  'get_history_entry_response',
  'session_configured',
  'item_started',
  'item_completed',
  'raw_response_item',
]);

function toUsage(u: TokenUsage): Usage {
  const usage = emptyUsage();
  const input = u.input_tokens ?? 0;
  const cached = u.cached_input_tokens ?? 0;
  usage.input = Math.max(0, input - cached);
  usage.cacheRead = cached;
  usage.output = u.output_tokens ?? 0;
  usage.reasoning = u.reasoning_output_tokens ?? 0;
  return usage;
}

function diffUsage(now: TokenUsage, prev: TokenUsage): TokenUsage {
  const d = (k: keyof TokenUsage) => (now[k] ?? 0) - (prev[k] ?? 0);
  return {
    input_tokens: d('input_tokens'),
    cached_input_tokens: d('cached_input_tokens'),
    output_tokens: d('output_tokens'),
    reasoning_output_tokens: d('reasoning_output_tokens'),
    total_tokens: d('total_tokens'),
  };
}

/** Parse a function_call_output string into text, exit code and duration. */
export function parseCodexOutput(output: unknown): {
  text: string;
  exitCode?: number;
  durationMs?: number;
} {
  if (isRecord(output)) {
    // Some versions store {content, success} objects.
    const text = str(output.content) ?? str(output.output) ?? JSON.stringify(output);
    const ok = output.success;
    return { text, ...(ok === false ? { exitCode: 1 } : {}) };
  }
  const s = typeof output === 'string' ? output : JSON.stringify(output ?? '');
  // Older format: JSON {output, metadata: {exit_code, duration_seconds}}
  if (s.startsWith('{')) {
    try {
      const j = JSON.parse(s) as unknown;
      if (isRecord(j) && (typeof j.output === 'string' || isRecord(j.metadata))) {
        const meta = isRecord(j.metadata) ? j.metadata : {};
        const exit = num(meta.exit_code);
        const dur = num(meta.duration_seconds);
        return {
          text: str(j.output) ?? '',
          ...(exit !== undefined ? { exitCode: exit } : {}),
          ...(dur !== undefined ? { durationMs: Math.round(dur * 1000) } : {}),
        };
      }
    } catch {
      // fall through to plain text
    }
  }
  // Newer format: "Exit code: 0\nWall time: 0.4 seconds\nOutput:\n..."
  const m =
    /^Exit code: (-?\d+)\r?\nWall time: ([\d.]+) seconds?\r?\n(?:Total output lines: \d+\r?\n)?Output:\r?\n?/.exec(
      s,
    );
  if (m) {
    return {
      text: s.slice(m[0].length),
      exitCode: Number(m[1]),
      durationMs: Math.round(Number(m[2]) * 1000),
    };
  }
  return { text: s };
}

export class CodexParser implements LineParser {
  private readonly b: SessionBuilder;
  private model: string | undefined;
  private prevTotal: TokenUsage | null = null;
  /** Model steps since the last token_count event; usage goes on the first. */
  private sinceTokens: Step[] = [];
  private readonly recentPrompts: string[] = [];
  private legacy = false;
  /** Encrypted reasoning was seen since the last token event. */
  private hiddenReasoning = false;
  /** apply_patch bodies until their result arrives. */
  private readonly patches = new Map<string, { patch: string; cwd: string | null }>();

  constructor(opts: ParserOptions) {
    this.b = new SessionBuilder('codex', opts);
  }

  get listable(): boolean {
    return this.b.listable;
  }

  push(line: string, lineNo: number): void {
    if (line.trim() === '') return;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      this.b.corrupt(lineNo);
      return;
    }
    if (!isRecord(raw)) {
      this.b.unknown(typeof raw, line, null);
      return;
    }
    // Legacy rollouts: header line, then bare response items.
    if (
      lineNo === 1 &&
      raw.payload === undefined &&
      typeof raw.id === 'string' &&
      'timestamp' in raw
    ) {
      this.legacy = true;
      this.b.setSessionId(raw.id);
      this.b.seeTime(parseTimestamp(raw.timestamp));
      this.b.warnings.formatVersion = 'legacy';
      return;
    }
    if (this.legacy && raw.payload === undefined) {
      if (raw.record_type === 'state') return this.b.skip('state');
      return this.responseItem(raw, null, line);
    }
    const env = Envelope.safeParse(raw);
    if (!env.success) {
      this.b.unknown(String(raw.type ?? 'unknown'), line, null);
      return;
    }
    const ts = parseTimestamp(env.data.timestamp);
    this.b.seeTime(ts);
    const p = isRecord(env.data.payload) ? env.data.payload : {};
    switch (env.data.type) {
      case 'session_meta':
        return this.sessionMeta(p, ts);
      case 'turn_context':
        this.model = str(p.model) ?? this.model;
        this.b.seeModel(this.model);
        this.b.seeCwd(str(p.cwd));
        return;
      case 'response_item':
        return this.responseItem(p, ts, line);
      case 'event_msg':
        return this.event(p, ts, line);
      case 'compacted':
        this.b.add({
          kind: 'system',
          id: this.b.nextId(),
          ts,
          subtype: 'compact',
          level: 'info',
          text: { text: 'Context compacted. Earlier messages were summarized.' },
        });
        return;
      default:
        this.b.unknown(env.data.type, line, ts);
    }
  }

  private sessionMeta(p: Record<string, unknown>, ts: number | null): void {
    this.b.setSessionId(str(p.id));
    this.b.seeTime(parseTimestamp(p.timestamp) ?? ts);
    this.b.seeCwd(str(p.cwd));
    const version = str(p.cli_version);
    if (version) {
      this.b.meta.agentVersion = version;
      this.b.warnings.formatVersion = version;
    }
    const git = isRecord(p.git) ? p.git : undefined;
    const branch = git ? str(git.branch) : undefined;
    if (branch) this.b.meta.gitBranch = branch;
  }

  private modelStep<T extends Step>(step: T): T {
    if (this.model) step.model = this.model;
    this.b.add(step);
    this.sinceTokens.push(step);
    return step;
  }

  private prompt(text: string, images: number, ts: number | null): void {
    const clean = stripInjected(text);
    if (!clean && images === 0) return;
    if (INJECTED_USER.some((re) => re.test(clean))) {
      this.b.skip('user:injected');
      return;
    }
    // The same prompt is recorded as a response item and as an event; keep one.
    const key = clean.slice(0, 500);
    if (this.recentPrompts.includes(key)) return;
    this.recentPrompts.push(key);
    if (this.recentPrompts.length > 4) this.recentPrompts.shift();
    const shell = /^<user_shell_command>([\s\S]*)<\/user_shell_command>$/.exec(clean);
    if (shell) {
      this.b.add({
        kind: 'prompt',
        id: this.b.nextId(),
        ts,
        text: clip(`! ${shell[1]!.trim()}`),
        images,
        command: '!',
      });
      return;
    }
    this.b.add({ kind: 'prompt', id: this.b.nextId(), ts, text: clip(clean), images });
    this.b.setTitle(clean, 'prompt');
  }

  private responseItem(p: Record<string, unknown>, ts: number | null, line: string): void {
    const type = str(p.type) ?? 'unknown';
    switch (type) {
      case 'message': {
        const m = MessageItem.safeParse(p);
        if (!m.success) return this.b.unknown('message', line, ts);
        const text = (m.data.content ?? [])
          .filter((c) => typeof c.text === 'string')
          .map((c) => c.text)
          .join('\n');
        const images = (m.data.content ?? []).filter((c) => c.type === 'input_image').length;
        if (m.data.role === 'user') return this.prompt(text, images, ts);
        if (m.data.role === 'assistant') {
          if (text.trim())
            this.modelStep({ kind: 'message', id: this.b.nextId(), ts, text: clip(text) });
          return;
        }
        this.b.skip(`message:${m.data.role}`);
        return;
      }
      case 'reasoning': {
        const summary = Array.isArray(p.summary)
          ? p.summary
              .map((s) => (isRecord(s) ? (str(s.text) ?? '') : ''))
              .filter(Boolean)
              .join('\n\n')
          : '';
        if (summary.trim())
          this.modelStep({ kind: 'thinking', id: this.b.nextId(), ts, text: clip(summary) });
        else {
          this.b.skip('reasoning:hidden');
          this.hiddenReasoning = true;
        }
        return;
      }
      case 'function_call':
      case 'custom_tool_call':
      case 'local_shell_call':
      case 'web_search_call':
      case 'tool_search_call':
        return this.toolCall(type, p, ts);
      case 'function_call_output':
      case 'custom_tool_call_output':
      case 'local_shell_call_output':
      case 'tool_search_output':
        return this.toolOutput(p, ts);
      case 'ghost_snapshot':
        return this.b.skip(type);
      default:
        this.b.unknown(`response_item/${type}`, line, ts);
    }
  }

  private toolCall(type: string, p: Record<string, unknown>, ts: number | null): void {
    const callId = str(p.call_id) ?? str(p.id) ?? this.b.nextId('call');
    let name = str(p.name) ?? type;
    let input: unknown;
    if (type === 'function_call') {
      const args = str(p.arguments) ?? '';
      try {
        input = JSON.parse(args);
      } catch {
        input = args;
      }
    } else if (type === 'custom_tool_call') {
      input = str(p.input) ?? p.input;
    } else if (type === 'local_shell_call') {
      name = 'local_shell';
      input = isRecord(p.action)
        ? { command: p.action.command, workdir: p.action.working_directory }
        : p.action;
    } else if (type === 'web_search_call') {
      name = 'web_search';
      input = isRecord(p.action) ? p.action : {};
    } else {
      input = p;
    }
    // Old rollouts ran apply_patch through the shell: ["apply_patch", "*** Begin Patch..."]
    if (isRecord(input) && Array.isArray(input.command) && input.command[0] === 'apply_patch') {
      name = 'apply_patch';
      input = String(input.command[1] ?? '');
    }
    const cwd =
      isRecord(input) && typeof input.workdir === 'string' ? input.workdir : this.b.meta.cwd;
    const info = codexToolInfo(name, input, cwd);
    const step: ToolStep = {
      kind: 'tool',
      id: this.b.nextId(),
      ts,
      toolId: callId,
      name,
      category: info.category,
      title: info.title,
      input:
        info.category === 'bash' && isRecord(input)
          ? clip(commandText(input.command ?? input.cmd))
          : clipJson(input),
      status: type === 'web_search_call' ? 'ok' : 'pending',
      changes: [],
    };
    if (info.readPaths?.length) step.readPaths = info.readPaths;
    if (name === 'apply_patch') {
      const patch =
        typeof input === 'string' ? input : isRecord(input) ? str(input.input) : undefined;
      if (patch) this.patches.set(callId, { patch, cwd });
    }
    this.modelStep(step);
  }

  private toolOutput(p: Record<string, unknown>, ts: number | null): void {
    const callId = str(p.call_id) ?? '';
    const step = this.b.tool(callId);
    if (!step) {
      this.b.warnings.orphanResults++;
      return;
    }
    const out = parseCodexOutput(p.output);
    step.output = clip(out.text);
    if (out.exitCode !== undefined) step.exitCode = out.exitCode;
    if (out.durationMs !== undefined) step.durationMs = out.durationMs;
    else if (ts !== null && step.ts !== null && ts >= step.ts) step.durationMs = ts - step.ts;
    step.status = out.exitCode !== undefined && out.exitCode !== 0 ? 'error' : 'ok';
    if (step.name === 'apply_patch' && /^(error|failed|Failed to)/i.test(out.text.trim()))
      step.status = 'error';
    const pending = this.patches.get(callId);
    this.patches.delete(callId);
    if (pending && step.status === 'ok') step.changes = parseApplyPatch(pending.patch, pending.cwd);
  }

  private event(p: Record<string, unknown>, ts: number | null, line: string): void {
    const type = str(p.type) ?? 'unknown';
    switch (type) {
      case 'user_message': {
        const images =
          (Array.isArray(p.images) ? p.images.length : 0) +
          (Array.isArray(p.local_images) ? p.local_images.length : 0);
        return this.prompt(str(p.message) ?? '', images, ts);
      }
      case 'token_count':
        return this.tokens(p, ts);
      case 'exec_command_end': {
        const step = this.b.tool(str(p.call_id) ?? '');
        const exit = num(p.exit_code);
        if (step && exit !== undefined) {
          step.exitCode = exit;
          if (exit !== 0) step.status = 'error';
        }
        return;
      }
      case 'patch_apply_end': {
        const step = this.b.tool(str(p.call_id) ?? '');
        if (step && p.success === false) step.status = 'error';
        return;
      }
      case 'turn_aborted':
        this.b.add({
          kind: 'system',
          id: this.b.nextId(),
          ts,
          subtype: 'interrupted',
          level: 'warning',
          text: { text: `Turn stopped${str(p.reason) ? ` (${str(p.reason)})` : ''}` },
        });
        return;
      case 'error':
      case 'stream_error':
        this.b.add({
          kind: 'system',
          id: this.b.nextId(),
          ts,
          subtype: type === 'error' ? 'api-error' : 'stream-error',
          level: type === 'error' ? 'error' : 'warning',
          text: clip(str(p.message) ?? type),
        });
        return;
      case 'context_compacted':
        this.b.add({
          kind: 'system',
          id: this.b.nextId(),
          ts,
          subtype: 'compact',
          level: 'info',
          text: { text: 'Context compacted. Earlier messages were summarized.' },
        });
        return;
      case 'entered_review_mode':
      case 'exited_review_mode':
        this.b.add({
          kind: 'system',
          id: this.b.nextId(),
          ts,
          subtype: type,
          level: 'info',
          text: {
            text: type === 'entered_review_mode' ? 'Entered review mode' : 'Exited review mode',
          },
        });
        return;
      default:
        if (SILENT_EVENTS.has(type)) this.b.skip(`event:${type}`);
        else {
          // Unknown UI events are not part of the conversation: count, don't show.
          this.b.skip(`event:${type}`);
          if (type.endsWith('_error')) this.b.unknown(`event_msg/${type}`, line, ts);
        }
    }
  }

  private tokens(p: Record<string, unknown>, ts: number | null): void {
    const info = isRecord(p.info) ? p.info : undefined;
    if (!info) return;
    const total = TokenUsage.safeParse(info.total_token_usage);
    const last = TokenUsage.safeParse(info.last_token_usage);
    let delta: TokenUsage | undefined;
    if (total.success) {
      if (this.prevTotal && (total.data.total_tokens ?? 0) === (this.prevTotal.total_tokens ?? 0))
        return; // repeated event
      delta =
        this.prevTotal && (total.data.total_tokens ?? 0) >= (this.prevTotal.total_tokens ?? 0)
          ? diffUsage(total.data, this.prevTotal)
          : last.success
            ? last.data
            : total.data;
      this.prevTotal = total.data;
    } else if (last.success) {
      delta = last.data;
    }
    if (!delta) return;
    const usage = priced(toUsage(delta), { model: this.model, ts });
    const onlyHidden = this.sinceTokens.length === 0 && this.hiddenReasoning;
    const target =
      this.sinceTokens[0] ??
      (onlyHidden
        ? undefined
        : this.b.steps.findLast((s) => s.kind !== 'prompt' && s.kind !== 'system'));
    if (target) {
      target.usage = target.usage ? addUsage(target.usage, usage) : usage;
      this.b.touch(target);
    } else this.b.addHidden(usage, ts, this.model);
    this.hiddenReasoning = false;
    this.sinceTokens = [];
  }

  snapshot(): Session {
    return this.b.snapshot();
  }

  takeTouched(): Set<Step> {
    return this.b.takeTouched();
  }

  finish(): Session {
    return this.b.finish();
  }
}
