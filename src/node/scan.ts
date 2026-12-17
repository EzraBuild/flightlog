import { open, readFile, stat } from 'node:fs/promises';
import { totalTokens, type AgentKind, type Session, type SessionMeta } from '../core/model.js';
import { ClaudeParser } from '../core/parse/claude.js';
import { CodexParser } from '../core/parse/codex.js';
import { parseGemini } from '../core/parse/gemini.js';
import { computeStats, lineTotals, mergeSubagent, usageTotal, type Stats } from '../core/stats.js';
import type { SessionFile } from './discover.js';
import { readLines } from './lines.js';
import { listSubagents, mapLimit, readSubagents } from './subagents.js';

/** Short totals for one subagent, so its row can be shown before it is loaded. */
export interface AgentSummary {
  steps: number;
  toolCalls: number;
  errors: number;
  files: number;
  added: number;
  removed: number;
  tokens: number;
  costUsd: number;
  /** Tokens of models whose price is not known. */
  unpriced: number;
}

export type SummaryMeta = Omit<SessionMeta, 'file' | 'id' | 'agent'>;

export interface SessionSummary {
  meta: SummaryMeta;
  stats: Stats;
  subagents: Record<string, AgentSummary>;
  corruptLines: number;
  unknownRecords: number;
}

/**
 * Changes whenever the session changes on disk, including its subagents, which
 * can be far larger than the main log.
 */
export async function fingerprint(f: SessionFile): Promise<string> {
  const parts = [f.size, f.mtimeMs];
  if (f.agent === 'claude-code') {
    const subs = await listSubagents(f.file);
    const infos = await mapLimit(subs, 32, (s) => stat(s.file).catch(() => null));
    let size = 0;
    let newest = 0;
    for (const i of infos) {
      size += i?.size ?? 0;
      newest = Math.max(newest, i?.mtimeMs ?? 0);
    }
    parts.push(subs.length, size, newest);
  }
  return parts.join(':');
}

function toMeta(meta: SessionMeta): SummaryMeta {
  const { file: _file, id: _id, agent: _agent, ...rest } = meta;
  return rest;
}

const summary = (s: Session): SessionSummary => ({
  meta: toMeta(s.meta),
  stats: computeStats(s.steps),
  subagents: {},
  corruptLines: s.warnings.corruptLines,
  unknownRecords: s.warnings.unknownRecords,
});

const newParser = (agent: AgentKind, file: string, idHint: string) => {
  const opts = { file, fallbackSessionId: idHint };
  return agent === 'codex' ? new CodexParser(opts) : new ClaudeParser(opts);
};

/**
 * Full totals for one session. Transcripts are summarized one by one and then
 * dropped, so a session with gigabytes of subagents needs little memory.
 */
export async function scanSession(f: SessionFile): Promise<SessionSummary> {
  if (f.agent === 'gemini') {
    const text = await readFile(f.file, 'utf8');
    return summary(parseGemini(text, { file: f.file, fallbackSessionId: f.idHint }));
  }
  const parser = newParser(f.agent, f.file, f.idHint);
  await readLines(f.file, parser);
  const out = summary(parser.finish());
  if (!(parser instanceof ClaudeParser)) return out;
  const errors = await readSubagents(f.file, parser.seen, ({ id, session }) => {
    const stats = computeStats(session.steps);
    mergeSubagent(out.stats, stats);
    const usage = usageTotal(stats);
    out.subagents[id] = {
      steps: stats.steps,
      toolCalls: stats.toolCalls,
      errors: stats.errors,
      files: Object.keys(stats.files).length,
      ...lineTotals(stats),
      tokens: totalTokens(usage),
      costUsd: usage.costUsd,
      unpriced: usage.unpriced,
    };
    for (const m of session.meta.models) if (!out.meta.models.includes(m)) out.meta.models.push(m);
    for (const c of session.meta.cwds) if (!out.meta.cwds.includes(c)) out.meta.cwds.push(c);
    out.corruptLines += session.warnings.corruptLines;
    out.unknownRecords += session.warnings.unknownRecords;
  });
  if (errors.length) throw new Error(errors.join('\n'));
  return out;
}

const EDGE_BYTES = 128 * 1024;
const LAST_EVENTS = 5;

/**
 * Title, dates and folder from the first and last part of a log, so a session
 * can be listed before it has been read in full. Totals are not known yet.
 */
export async function peekSession(f: SessionFile): Promise<SummaryMeta> {
  if (f.agent === 'gemini') return (await scanSession(f)).meta;
  const parser = newParser(f.agent, f.file, f.idHint);
  const fh = await open(f.file, 'r');
  try {
    const read = async (from: number, length: number) => {
      const { buffer, bytesRead } = await fh.read(Buffer.alloc(length), 0, length, from);
      return buffer.toString('utf8', 0, bytesRead).split('\n');
    };
    const head = await read(0, Math.min(f.size, EDGE_BYTES));
    const whole = f.size <= EDGE_BYTES;
    if (!whole) head.pop(); // Cut in the middle of a line.
    for (const [i, line] of head.entries()) {
      parser.push(line, i + 1);
      if (parser.listable) break;
    }
    // The first piece of the end is the rest of a line we did not see the start of.
    const from = Math.max(EDGE_BYTES, f.size - EDGE_BYTES);
    const tail = whole ? head : (await read(from, f.size - from)).slice(1);
    // Titles are short records of their own. The end time comes from the last
    // events; many records after them have no timestamp.
    const isTitle = (line: string) => /^\{"type":"[a-z-]*(title|summary)"/.test(line);
    const isEvent = (line: string) =>
      /"timestamp":"/.test(line) && (f.agent === 'codex' || line.includes('"uuid":"'));
    const last = tail.filter(isEvent).slice(-LAST_EVENTS);
    for (const line of tail) if (isTitle(line)) parser.push(line, 0);
    for (const line of last) parser.push(line, 0);
    const meta = toMeta(parser.finish().meta);
    if (last.length === 0) meta.endedAt = f.mtimeMs;
    meta.startedAt ??= meta.endedAt;
    return meta;
  } finally {
    await fh.close();
  }
}
