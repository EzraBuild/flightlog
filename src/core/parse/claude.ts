import { z } from 'zod';
import {
  clip,
  emptyUsage,
  type DeclinedBy,
  type Session,
  type Step,
  type ToolStep,
  type Usage,
} from '../model.js';
import {
  clipJson,
  emptySeen,
  isRecord,
  num,
  parseTimestamp,
  SessionBuilder,
  str,
  stripInjected,
  type HiddenUsage,
  type LineParser,
  type ParserOptions,
  type SeenRecords,
} from './common.js';
import { claudeChanges } from '../diff/extract.js';
import { priced } from '../pricing.js';
import { claudeToolInfo } from './tools.js';

/**
 * Claude Code transcript parser.
 * Format: one JSON record per line in ~/.claude/projects/<project>/<session>.jsonl.
 * Conversation records (user, assistant, system) carry a uuid; many other record
 * types are sidecar metadata that we skip on purpose. Assistant responses are
 * streamed as one line per content block, all sharing `message.id` and repeating
 * `usage`, so usage is de-duplicated by message id.
 */

/** Sidecar metadata record types. Skipped without parsing when possible. */
const METADATA_TYPES = new Set([
  'session-owner',
  'derived-from',
  'api-request-route',
  'queue-operation',
  'data-flow-records',
  'data-flow-incomplete',
  'atis-latch',
  'last-prompt',
  'api-request-shape',
  'api-request-blob',
  'api-request',
  'mode',
  'permission-mode',
  'file-history-snapshot',
  'file-history-delta',
  'tools-used',
  'fork-context-ref',
  'bridge-session',
  'artifact-autoreact-ledger',
  'frame-link',
  'artifact-comment-monitor',
  'continued-in',
  'attachment',
  // A declined tool call. The call and its error result, with the same message,
  // are in the log as tool_use and tool_result, so the step already shows it.
  'declined-call',
]);

/** Metadata types we read (titles, cost, links). */
const USED_METADATA = new Set([
  'ai-title',
  'custom-title',
  'summary',
  'cost-state',
  'pr-link',
  'agent-name',
]);

const Envelope = z.object({
  type: z.string(),
  uuid: z.string().optional(),
  timestamp: z.string().optional(),
  sessionId: z.string().optional(),
  cwd: z.string().optional(),
  gitBranch: z.string().optional(),
  version: z.string().optional(),
  agentId: z.string().optional(),
  isSidechain: z.boolean().optional(),
  isMeta: z.boolean().optional(),
  isCompactSummary: z.boolean().optional(),
  isApiErrorMessage: z.boolean().optional(),
  subtype: z.string().optional(),
  level: z.string().optional(),
  content: z.unknown().optional(),
  message: z.unknown().optional(),
  toolUseResult: z.unknown().optional(),
});
type Envelope = z.infer<typeof Envelope>;

const UsageSchema = z.object({
  input_tokens: z.number().optional(),
  output_tokens: z.number().optional(),
  cache_read_input_tokens: z.number().nullish(),
  cache_creation_input_tokens: z.number().nullish(),
  cache_creation: z
    .object({
      ephemeral_5m_input_tokens: z.number().optional(),
      ephemeral_1h_input_tokens: z.number().optional(),
    })
    .nullish(),
  output_tokens_details: z.object({ thinking_tokens: z.number().optional() }).nullish(),
  speed: z.string().nullish(),
});

const Block = z.object({ type: z.string() }).loose();
const Message = z.object({
  id: z.string().optional(),
  model: z.string().optional(),
  content: z.union([z.string(), z.array(Block)]).optional(),
  usage: UsageSchema.nullish(),
});

const TextBlock = z.object({ text: z.string() });
const ThinkingBlock = z.object({ thinking: z.string().optional() });
const ToolUseBlock = z.object({ id: z.string(), name: z.string(), input: z.unknown() });
const ToolResultBlock = z.object({
  tool_use_id: z.string(),
  content: z.unknown().optional(),
  is_error: z.boolean().nullish(),
});

function toUsage(u: z.infer<typeof UsageSchema>): Usage {
  const usage = emptyUsage();
  usage.input = u.input_tokens ?? 0;
  usage.output = u.output_tokens ?? 0;
  usage.cacheRead = u.cache_read_input_tokens ?? 0;
  const created = u.cache_creation_input_tokens ?? 0;
  const c5 = u.cache_creation?.ephemeral_5m_input_tokens;
  const c1 = u.cache_creation?.ephemeral_1h_input_tokens;
  if (c5 !== undefined || c1 !== undefined) {
    usage.cacheWrite5m = c5 ?? 0;
    usage.cacheWrite1h = c1 ?? 0;
  } else {
    usage.cacheWrite5m = created;
  }
  usage.reasoning = u.output_tokens_details?.thinking_tokens ?? 0;
  return usage;
}

/** Flatten tool_result content (string or blocks) to display text. */
export function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content))
    return content === undefined || content === null ? '' : JSON.stringify(content);
  const parts: string[] = [];
  for (const b of content) {
    if (!isRecord(b)) continue;
    if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
    else if (b.type === 'image') parts.push('[image]');
    else if (b.type === 'tool_reference') parts.push(`[tool: ${str(b.tool_name) ?? '?'}]`);
    else parts.push(`[${String(b.type)}]`);
  }
  return parts.join('\n');
}

/**
 * What Claude Code's `toolDenialKind` says about a tool result: the call never
 * ran, or it was stopped. It sits on the record that holds the result (seen in
 * logs since September 2026). Null when the record has none.
 */
export function denialOf(
  kind: unknown,
): { status: 'declined'; by: DeclinedBy } | { status: 'interrupted' } | null {
  if (typeof kind !== 'string' || !kind) return null;
  switch (kind) {
    case 'interrupted':
    case 'cancelled':
      return { status: 'interrupted' };
    case 'user-rejected':
      return { status: 'declined', by: 'person' };
    case 'automode-blocked':
      return { status: 'declined', by: 'auto-mode' };
    case 'automode-unavailable':
      return { status: 'declined', by: 'auto-mode-unavailable' };
    case 'permission-rule':
      return { status: 'declined', by: 'rule' };
    default:
      return { status: 'declined', by: 'other' };
  }
}

const INTERRUPT_RE = /^\[Request interrupted by user[^\]]*\]$/;
const tagContent = (text: string, tag: string): string | undefined => {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text);
  return m ? m[1]!.trim() : undefined;
};

export class ClaudeParser implements LineParser {
  private readonly b: SessionBuilder;
  /** First step created for each assistant message id, where usage is attached. */
  private readonly usageStep = new Map<string, Step>();
  private pendingCompact: Step | null = null;
  /** Raw inputs of edit tools until their result arrives (needed to compute diffs). */
  private readonly rawInputs = new Map<string, unknown>();
  /** Usage of responses with no visible step so far (e.g. hidden thinking), and where they happened. */
  private readonly pendingUsage = new Map<
    string,
    { usage: Usage; ts: number | null; model: string | undefined; at: number }
  >();
  /** Records this transcript owns, for de-duplicating the subagents it starts. */
  readonly seen: SeenRecords = emptySeen();
  private readonly inherited: SeenRecords | undefined;

  constructor(opts: ParserOptions) {
    this.b = new SessionBuilder('claude-code', opts);
    this.inherited = opts.inherited;
  }

  skipByPrefix(prefix: string): boolean {
    const m = /^\{"type":"([^"]+)"/.exec(prefix);
    if (!m) return false;
    const type = m[1]!;
    if (METADATA_TYPES.has(type)) {
      this.b.skip(type);
      return true;
    }
    return false;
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
    const parsed = Envelope.safeParse(raw);
    if (!parsed.success) {
      // Valid JSON but not a record we understand at all.
      this.b.unknown(isRecord(raw) ? String(raw.type ?? 'unknown') : typeof raw, line, null);
      return;
    }
    const rec = parsed.data;
    const ts = parseTimestamp(rec.timestamp);
    const isConversation = rec.uuid !== undefined;

    if (rec.uuid !== undefined) {
      if (this.inherited?.uuids.has(rec.uuid)) {
        this.b.skip('inherited');
        return;
      }
      this.seen.uuids.add(rec.uuid);
    }
    if (isConversation) {
      this.b.setSessionId(rec.sessionId);
      this.b.seeTime(ts);
      this.b.seeCwd(rec.cwd);
      if (rec.gitBranch && rec.gitBranch !== 'HEAD') this.b.meta.gitBranch = rec.gitBranch;
      if (rec.version) {
        this.b.meta.agentVersion = rec.version;
        this.b.warnings.formatVersion = rec.version;
      }
    }

    switch (rec.type) {
      case 'user':
        return this.user(rec, ts, raw as Record<string, unknown>);
      case 'assistant':
        return this.assistant(rec, ts, line);
      case 'system':
        return this.system(rec, ts, raw as Record<string, unknown>);
      default:
        break;
    }
    if (USED_METADATA.has(rec.type)) return this.metadata(raw as Record<string, unknown>);
    if (METADATA_TYPES.has(rec.type)) {
      this.b.skip(rec.type);
      return;
    }
    if (isConversation) this.b.unknown(rec.type, line, ts);
    else this.b.skip(rec.type);
  }

  private metadata(r: Record<string, unknown>): void {
    switch (r.type) {
      case 'custom-title':
        this.b.setTitle(str(r.customTitle) ?? '', 'custom');
        break;
      case 'ai-title':
        this.b.setTitle(str(r.aiTitle) ?? '', 'agent');
        break;
      case 'summary':
        this.b.setTitle(str(r.summary) ?? '', 'agent');
        break;
      case 'cost-state': {
        const cost = num(r.totalCostUSD);
        if (cost !== undefined) this.b.meta.recordedCostUsd = cost;
        break;
      }
      case 'pr-link': {
        const url = str(r.prUrl);
        if (url && !this.b.meta.prLinks.includes(url)) this.b.meta.prLinks.push(url);
        break;
      }
      default:
        this.b.skip(String(r.type));
    }
  }

  private user(rec: Envelope, ts: number | null, raw: Record<string, unknown>): void {
    if (rec.isMeta) {
      this.b.skip('user:meta');
      return;
    }
    if (rec.isCompactSummary) {
      this.b.skip('user:compact-summary');
      if (this.pendingCompact && this.pendingCompact.kind === 'system') {
        const msg = Message.safeParse(rec.message);
        const text = msg.success && typeof msg.data.content === 'string' ? msg.data.content : '';
        if (text) {
          this.pendingCompact.text = clip(this.pendingCompact.text.text + '\n\n' + text);
          this.b.touch(this.pendingCompact);
        }
      }
      this.pendingCompact = null;
      return;
    }
    const msg = Message.safeParse(rec.message);
    if (!msg.success) {
      this.b.unknown('user', JSON.stringify(raw).slice(0, 2000), ts);
      return;
    }
    const content = msg.data.content;
    if (typeof content === 'string') {
      this.promptText(content, 0, ts);
      return;
    }
    if (!content) return;
    let text = '';
    let images = 0;
    let resultIndex = 0;
    for (const block of content) {
      if (block.type === 'tool_result') {
        const tr = ToolResultBlock.safeParse(block);
        if (tr.success) {
          // The record's own fields describe its first result.
          const first = resultIndex === 0;
          this.toolResult(
            tr.data,
            first ? rec.toolUseResult : undefined,
            first ? raw.toolDenialKind : undefined,
            ts,
          );
          resultIndex++;
        }
      } else if (block.type === 'text') {
        const t = TextBlock.safeParse(block);
        if (t.success) text += (text ? '\n' : '') + t.data.text;
      } else if (block.type === 'image' || block.type === 'document') {
        images++;
      }
    }
    if (text.trim() || images > 0) this.promptText(text, images, ts);
  }

  private promptText(rawText: string, images: number, ts: number | null): void {
    const text = stripInjected(rawText);
    if (!text && images === 0) return;
    if (INTERRUPT_RE.test(text)) {
      this.b.add({
        kind: 'system',
        id: this.b.nextId(),
        ts,
        subtype: 'interrupted',
        level: 'warning',
        text: { text: 'Interrupted by the user' },
      });
      return;
    }
    const localOut = tagContent(text, 'local-command-stdout') ?? tagContent(text, 'bash-stdout');
    const localErr = tagContent(text, 'local-command-stderr') ?? tagContent(text, 'bash-stderr');
    if (localOut !== undefined || localErr !== undefined) {
      const out = [localOut, localErr].filter(Boolean).join('\n');
      this.b.add({
        kind: 'system',
        id: this.b.nextId(),
        ts,
        subtype: 'local-command',
        level: localErr ? 'warning' : 'info',
        text: clip(out || '(no output)'),
      });
      return;
    }
    const commandName = tagContent(text, 'command-name');
    if (commandName !== undefined) {
      const args = tagContent(text, 'command-args') ?? '';
      const shown = `${commandName}${args ? ' ' + args : ''}`;
      this.b.add({
        kind: 'prompt',
        id: this.b.nextId(),
        ts,
        text: clip(shown),
        images,
        command: commandName,
      });
      return;
    }
    const bashInput = tagContent(text, 'bash-input');
    if (bashInput !== undefined) {
      this.b.add({
        kind: 'prompt',
        id: this.b.nextId(),
        ts,
        text: clip(`! ${bashInput}`),
        images,
        command: '!',
      });
      return;
    }
    this.b.add({ kind: 'prompt', id: this.b.nextId(), ts, text: clip(text), images });
    if (!this.b.opts.agentId) this.b.setTitle(text, 'prompt');
  }

  private assistant(rec: Envelope, ts: number | null, line: string): void {
    const msg = Message.safeParse(rec.message);
    if (!msg.success) {
      this.b.unknown('assistant', line, ts);
      return;
    }
    const m = msg.data;
    const model = m.model && !m.model.startsWith('<') ? m.model : undefined;
    this.b.seeModel(model);
    const msgId = m.id;
    if (msgId) this.seen.messageIds.add(msgId);
    // A response the parent already counted: show new blocks, don't bill it again.
    const billed = msgId !== undefined && this.inherited?.messageIds.has(msgId) === true;
    const usage =
      m.usage && !billed
        ? priced(toUsage(m.usage), { model, ts, fast: m.usage.speed === 'fast' })
        : undefined;

    if (rec.isApiErrorMessage) {
      const text = Array.isArray(m.content)
        ? m.content.map((b) => (typeof b.text === 'string' ? b.text : '')).join('\n')
        : (m.content ?? 'API error');
      this.b.add({
        kind: 'system',
        id: this.b.nextId(),
        ts,
        subtype: 'api-error',
        level: 'error',
        text: clip(text || 'API error'),
      });
      return;
    }

    const created: Step[] = [];
    const blocks =
      typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content ?? []);
    for (const block of blocks) {
      switch (block.type) {
        case 'text': {
          const t = TextBlock.safeParse(block);
          if (t.success && t.data.text.trim()) {
            created.push(
              this.b.add({
                kind: 'message',
                id: this.b.nextId(),
                ts,
                model,
                text: clip(t.data.text),
              }),
            );
          }
          break;
        }
        case 'thinking': {
          const t = ThinkingBlock.safeParse(block);
          const text = t.success ? (t.data.thinking ?? '') : '';
          // Recent models omit thinking text by default; nothing to show then.
          if (text.trim()) {
            created.push(
              this.b.add({ kind: 'thinking', id: this.b.nextId(), ts, model, text: clip(text) }),
            );
          } else this.b.skip('thinking:hidden');
          break;
        }
        case 'redacted_thinking':
          this.b.skip('thinking:redacted');
          break;
        case 'tool_use':
        case 'server_tool_use': {
          const tu = ToolUseBlock.safeParse(block);
          if (!tu.success) {
            created.push(this.unknownBlock(block, ts, model));
            break;
          }
          if (this.inherited?.toolIds.has(tu.data.id)) {
            this.b.skip('inherited');
            break;
          }
          this.seen.toolIds.add(tu.data.id);
          const info = claudeToolInfo(tu.data.name, tu.data.input, this.b.meta.cwd);
          const step: ToolStep = {
            kind: 'tool',
            id: this.b.nextId(),
            ts,
            model,
            toolId: tu.data.id,
            name: tu.data.name,
            category: info.category,
            title: info.title,
            input: clipJson(tu.data.input),
            status: 'pending',
            changes: [],
          };
          if (info.readPaths?.length) step.readPaths = info.readPaths;
          if (info.category === 'edit' || info.category === 'write') {
            this.rawInputs.set(tu.data.id, tu.data.input);
          }
          created.push(this.b.add(step));
          break;
        }
        case 'web_search_tool_result':
        case 'web_fetch_tool_result': {
          const id = str(block.tool_use_id);
          const step = id ? this.b.tool(id) : undefined;
          if (step) {
            step.output = clip(JSON.stringify(block.content ?? '', null, 2));
            step.status = 'ok';
          } else this.b.warnings.orphanResults++;
          break;
        }
        default:
          created.push(this.unknownBlock(block, ts, model));
      }
    }

    // Attach usage once per API message: to the first step, updated by later lines.
    if (usage && msgId) {
      let target = this.usageStep.get(msgId);
      if (!target && created[0]) {
        target = created[0];
        this.usageStep.set(msgId, target);
      }
      if (target) {
        target.usage = usage;
        this.b.touch(target);
      } else {
        const first = this.pendingUsage.get(msgId);
        this.pendingUsage.set(msgId, {
          usage,
          ts: first?.ts ?? ts,
          model,
          at: first?.at ?? this.b.steps.length,
        });
      }
    } else if (usage && created[0]) {
      created[0].usage = usage;
    }
    // The response got a visible step after all: that step carries its usage.
    if (msgId && this.usageStep.has(msgId)) this.pendingUsage.delete(msgId);
  }

  private unknownBlock(
    block: Record<string, unknown>,
    ts: number | null,
    model: string | undefined,
  ): Step {
    this.b.warnings.unknownRecords++;
    return this.b.add({
      kind: 'unknown',
      id: this.b.nextId('u'),
      ts,
      model,
      recordType: `assistant/${String(block.type)}`,
      preview: clip(JSON.stringify(block), 2000),
    });
  }

  private toolResult(
    tr: z.infer<typeof ToolResultBlock>,
    toolUseResult: unknown,
    denialKind: unknown,
    ts: number | null,
  ): void {
    const step = this.b.tool(tr.tool_use_id);
    if (!step) {
      if (this.inherited?.toolIds.has(tr.tool_use_id)) this.b.skip('inherited');
      else this.b.warnings.orphanResults++;
      return;
    }
    const text = resultText(tr.content);
    step.output = clip(text);
    const meta = isRecord(toolUseResult) ? toolUseResult : undefined;
    const denial = denialOf(denialKind);
    delete step.declinedBy;
    if (denial) {
      step.status = denial.status;
      if (denial.status === 'declined') step.declinedBy = denial.by;
    } else if (meta?.interrupted === true) step.status = 'interrupted';
    else if (tr.is_error) step.status = 'error';
    else step.status = 'ok';
    if (step.category === 'bash' && step.status !== 'declined') {
      const m = /^Exit code (-?\d+)/m.exec(text);
      if (m) step.exitCode = Number(m[1]);
      else if (step.status === 'ok') step.exitCode = 0;
    }
    // A declined call never ran: the time until the answer is not run time.
    if (step.status !== 'declined' && ts !== null && step.ts !== null && ts >= step.ts)
      step.durationMs = ts - step.ts;
    const rawInput = this.rawInputs.get(tr.tool_use_id);
    this.rawInputs.delete(tr.tool_use_id);
    // Failed or interrupted edits change nothing. Commands may still have changed files.
    const editOk = (step.category === 'edit' || step.category === 'write') && step.status === 'ok';
    if (editOk || (step.category === 'bash' && meta?.bashEditDiff)) {
      step.changes = claudeChanges(step.name, rawInput, toolUseResult, this.b.meta.cwd);
    }
    // Any tool can start a subagent (Agent, Task, Skill, ...).
    const agentId = str(meta?.agentId);
    if (agentId) step.subagent = { agentId, label: step.title, steps: [], link: 'result' };
  }

  private system(rec: Envelope, ts: number | null, raw: Record<string, unknown>): void {
    const content =
      typeof rec.content === 'string'
        ? stripInjected(rec.content)
            .replace(/<\/?local-command-std(?:out|err)>/g, '')
            .trim()
        : '';
    switch (rec.subtype) {
      case 'compact_boundary': {
        const step = this.b.add({
          kind: 'system',
          id: this.b.nextId(),
          ts,
          subtype: 'compact',
          level: 'info',
          text: { text: 'Context compacted. Earlier messages were summarized.' },
        });
        this.pendingCompact = step;
        return;
      }
      case 'api_error':
        this.b.add({
          kind: 'system',
          id: this.b.nextId(),
          ts,
          subtype: 'api-error',
          level: 'warning',
          text: { text: content || apiErrorText(raw) },
        });
        return;
      case 'turn_duration':
      case 'away_summary':
      case 'bridge_status':
      case 'stop_hook_summary':
        this.b.skip(`system:${rec.subtype}`);
        return;
      default: {
        const level =
          rec.level === 'error' ? 'error' : rec.level === 'warning' ? 'warning' : 'info';
        if (!content) {
          this.b.skip(`system:${rec.subtype ?? 'unknown'}`);
          return;
        }
        this.b.add({
          kind: 'system',
          id: this.b.nextId(),
          ts,
          subtype: rec.subtype ?? 'system',
          level,
          text: clip(content),
        });
      }
    }
  }

  /** Responses with usage and no visible step. From the end, so earlier positions stay valid. */
  private hidden(): HiddenUsage[] {
    return [...this.pendingUsage].reverse().map(([key, h]) => ({ ...h, key }));
  }

  snapshot(): Session {
    return this.b.snapshot(this.hidden());
  }

  takeTouched(): Set<Step> {
    return this.b.takeTouched();
  }

  finish(): Session {
    const session = this.b.finish(this.hidden());
    this.pendingUsage.clear();
    return session;
  }
}

/** "API error, retry 2 of 10" from the retry fields of an api_error record. */
function apiErrorText(r: Record<string, unknown>): string {
  const attempt = num(r.retryAttempt);
  const max = num(r.maxRetries);
  if (attempt === undefined) return 'API error (retried)';
  return `API error, retry ${attempt}${max === undefined ? '' : ` of ${max}`}`;
}
