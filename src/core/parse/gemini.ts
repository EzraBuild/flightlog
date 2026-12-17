import { clip, emptyUsage, type Session, type Step, type ToolStep, type Usage } from '../model.js';
import {
  clipJson,
  isRecord,
  num,
  parseTimestamp,
  SessionBuilder,
  str,
  type ParserOptions,
} from './common.js';
import { geminiChanges } from '../diff/extract.js';
import { priced } from '../pricing.js';
import { geminiToolInfo } from './tools.js';

/**
 * Gemini CLI session parser.
 * Location: ~/.gemini/tmp/<project>/chats/session-<time>-<id>.jsonl (newer) or
 * .json (older, one ConversationRecord document). JSONL lines are a metadata
 * record, message records (a later record with the same id replaces the
 * earlier one), `$set` metadata updates, `$patch` message patches and
 * `$rewindTo` rewinds. We apply them the way the CLI's own loader does.
 */

type Msg = Record<string, unknown> & { id: string };

function partsText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(partsText).join('');
  if (isRecord(content)) {
    if (typeof content.text === 'string') return content.thought === true ? '' : content.text;
    if (isRecord(content.functionResponse)) {
      const resp = content.functionResponse.response;
      if (isRecord(resp)) {
        if (typeof resp.output === 'string') return resp.output;
        if (typeof resp.error === 'string') return resp.error;
      }
      return JSON.stringify(resp ?? '');
    }
  }
  return '';
}

function toUsage(t: Record<string, unknown>): Usage {
  const u = emptyUsage();
  const input = num(t.input) ?? 0;
  const cached = num(t.cached) ?? 0;
  const thoughts = num(t.thoughts) ?? 0;
  const tool = num(t.tool) ?? 0;
  u.input = Math.max(0, input - cached) + tool;
  u.cacheRead = cached;
  u.output = (num(t.output) ?? 0) + thoughts;
  u.reasoning = thoughts;
  return u;
}

/** Rebuild the message list from a JSONL session, applying patches and rewinds. */
function loadJsonl(
  text: string,
  b: SessionBuilder,
): { meta: Record<string, unknown>; messages: Msg[] } {
  let meta: Record<string, unknown> = {};
  const messages = new Map<string, Msg>();
  let lineNo = 0;
  for (const line of text.split('\n')) {
    lineNo++;
    if (!line.trim()) continue;
    let r: unknown;
    try {
      r = JSON.parse(line);
    } catch {
      b.corrupt(lineNo);
      continue;
    }
    if (!isRecord(r)) continue;
    if (typeof r.$rewindTo === 'string') {
      let found = false;
      for (const id of [...messages.keys()]) {
        if (id === r.$rewindTo) found = true;
        if (found) messages.delete(id);
      }
      if (!found) messages.clear();
      b.skip('$rewindTo');
    } else if (isRecord(r.$patch)) {
      const patch = r.$patch;
      const updates = Array.isArray(patch.updates) ? patch.updates : [patch];
      for (const u of updates) {
        if (!isRecord(u) || typeof u.id !== 'string') continue;
        const existing = messages.get(u.id);
        if (!existing) continue;
        if (u.content !== undefined) existing.content = u.content;
        if (Array.isArray(u.toolCalls) && Array.isArray(existing.toolCalls)) {
          for (const tcPatch of u.toolCalls) {
            if (!isRecord(tcPatch)) continue;
            const tc = (existing.toolCalls as unknown[]).find(
              (t) => isRecord(t) && t.id === tcPatch.id,
            );
            if (isRecord(tc) && 'result' in tcPatch) tc.result = tcPatch.result;
          }
        }
      }
      if (Array.isArray(patch.removeIds))
        for (const id of patch.removeIds) messages.delete(String(id));
      b.skip('$patch');
    } else if (isRecord(r.$set)) {
      if (Array.isArray(r.$set.messages)) {
        messages.clear();
        for (const m of r.$set.messages)
          if (isRecord(m) && typeof m.id === 'string') messages.set(m.id, m as Msg);
      }
      meta = { ...meta, ...r.$set, messages: undefined };
    } else if (typeof r.id === 'string') {
      messages.set(r.id, r as Msg);
    } else if (typeof r.sessionId === 'string') {
      meta = { ...meta, ...r };
    } else {
      b.skip('unknown-record');
    }
  }
  return { meta, messages: [...messages.values()] };
}

export function parseGemini(text: string, opts: ParserOptions): Session {
  const b = new SessionBuilder('gemini', opts);
  let meta: Record<string, unknown>;
  let messages: Msg[];
  // Older versions: one JSON document. JSONL with 2+ records fails this parse fast.
  let legacy: unknown;
  try {
    legacy = JSON.parse(text);
  } catch {
    legacy = undefined;
  }
  if (isRecord(legacy) && Array.isArray(legacy.messages)) {
    meta = legacy;
    messages = legacy.messages.filter((m): m is Msg => isRecord(m) && typeof m.id === 'string');
    b.warnings.formatVersion = 'json';
  } else {
    const loaded = loadJsonl(text, b);
    meta = loaded.meta;
    messages = loaded.messages;
    b.warnings.formatVersion = 'jsonl';
  }

  b.setSessionId(str(meta.sessionId));
  b.seeTime(parseTimestamp(meta.startTime));
  b.seeTime(parseTimestamp(meta.lastUpdated));
  b.seeCwd(opts.cwd);
  if (Array.isArray(meta.directories)) for (const d of meta.directories) b.seeCwd(str(d));
  const summary = str(meta.summary);
  if (summary) b.setTitle(summary, 'agent');

  for (const m of messages) {
    const ts = parseTimestamp(m.timestamp);
    b.seeTime(ts);
    const type = str(m.type) ?? 'unknown';
    const content = partsText(m.displayContent ?? m.content);
    switch (type) {
      case 'user': {
        if (!content.trim()) break;
        b.add({ kind: 'prompt', id: b.nextId(), ts, text: clip(content), images: 0 });
        b.setTitle(content, 'prompt');
        break;
      }
      case 'gemini': {
        const model = str(m.model);
        b.seeModel(model);
        let first: Step | undefined;
        const thoughts = Array.isArray(m.thoughts) ? m.thoughts : [];
        for (const t of thoughts) {
          if (!isRecord(t)) continue;
          const txt = [str(t.subject), str(t.description)].filter(Boolean).join(': ');
          if (!txt) continue;
          const s = b.add({
            kind: 'thinking',
            id: b.nextId(),
            ts: parseTimestamp(t.timestamp) ?? ts,
            model,
            text: clip(txt),
          });
          first ??= s;
        }
        if (content.trim()) {
          const s = b.add({ kind: 'message', id: b.nextId(), ts, model, text: clip(content) });
          first ??= s;
        }
        const calls = Array.isArray(m.toolCalls) ? m.toolCalls : [];
        for (const tc of calls) {
          if (!isRecord(tc)) continue;
          const name = str(tc.name) ?? 'tool';
          const info = geminiToolInfo(name, tc.args, b.meta.cwd);
          const status = str(tc.status) ?? '';
          const resultDisplay = tc.resultDisplay;
          const outText = typeof resultDisplay === 'string' ? resultDisplay : partsText(tc.result);
          const step: ToolStep = {
            kind: 'tool',
            id: b.nextId(),
            ts: parseTimestamp(tc.timestamp) ?? ts,
            model,
            toolId: str(tc.id) ?? b.nextId('call'),
            name,
            category: info.category,
            title: info.title,
            input: clipJson(tc.args),
            output: clip(outText),
            status:
              status === 'success'
                ? 'ok'
                : status === 'error'
                  ? 'error'
                  : status === 'cancelled'
                    ? 'interrupted'
                    : tc.result === undefined
                      ? 'pending'
                      : 'ok',
            changes: [],
          };
          if (info.readPaths?.length) step.readPaths = info.readPaths;
          if (step.status === 'ok' && (info.category === 'edit' || info.category === 'write')) {
            step.changes = geminiChanges(name, tc.args, resultDisplay, b.meta.cwd);
          }
          b.add(step);
          first ??= step;
        }
        if (isRecord(m.tokens)) {
          const usage = priced(toUsage(m.tokens), { model, ts });
          if (first) first.usage = usage;
          else b.addHidden(usage, ts, model);
        }
        break;
      }
      case 'info':
      case 'warning':
      case 'error': {
        if (!content.trim()) break;
        b.add({
          kind: 'system',
          id: b.nextId(),
          ts,
          subtype: type,
          level: type,
          text: clip(content),
        });
        break;
      }
      default:
        b.unknown(`message/${type}`, JSON.stringify(m).slice(0, 2000), ts);
    }
  }
  return b.finish();
}
