import { open, stat } from 'node:fs/promises';
import type { AgentKind, Session, SessionMeta } from '../core/model.js';
import { ClaudeParser } from '../core/parse/claude.js';
import { CodexParser } from '../core/parse/codex.js';
import { indexSteps, type IndexedStep } from '../core/search.js';
import { computeStats, mergeSubagent, type Stats } from '../core/stats.js';
import type { SessionFile } from './discover.js';
import { readGemini } from './gemini.js';
import { flightreelHome } from './home.js';
import { readLines } from './lines.js';
import { attachSnapshots } from './snapshots.js';
import { listSubagents, mapLimit, readSubagents } from './subagents.js';

export type SummaryMeta = Omit<SessionMeta, 'file' | 'id' | 'agent'>;

export interface SessionSummary {
  meta: SummaryMeta;
  /** Totals of the session, subagents included. */
  stats: Stats;
  /** Totals of each subagent alone, so it can be shown before it is loaded. */
  subagents: Record<string, Stats>;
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

export interface Scanned {
  summary: SessionSummary;
  /** What search keeps of the session and its subagents. */
  search: IndexedStep[];
}

/** Full totals for one session. */
export async function scanSession(f: SessionFile): Promise<SessionSummary> {
  return (await scanForIndex(f)).summary;
}

/**
 * Full totals for one session, and its search text. Transcripts are read one by
 * one and then dropped, so a session with gigabytes of subagents needs little memory.
 */
export async function scanForIndex(f: SessionFile): Promise<Scanned> {
  if (f.agent === 'gemini') {
    const session = await readGemini(f.file, f.idHint);
    return { summary: summary(session), search: indexSteps(session.steps) };
  }
  const parser = newParser(f.agent, f.file, f.idHint);
  await readLines(f.file, parser);
  const main = parser.finish();
  const search = indexSteps(main.steps);
  if (!(parser instanceof ClaudeParser)) return { summary: summary(main), search };
  // File changes of shell commands, recorded by the snapshot hook.
  const home = flightreelHome();
  attachSnapshots(main.steps, main.meta.sessionId, home);
  const out = summary(main);
  const errors = await readSubagents(f.file, parser.seen, ({ id, session }) => {
    attachSnapshots(session.steps, main.meta.sessionId, home);
    for (const e of indexSteps(session.steps)) search.push(e);
    const stats = computeStats(session.steps);
    mergeSubagent(out.stats, stats);
    out.subagents[id] = stats;
    for (const m of session.meta.models) if (!out.meta.models.includes(m)) out.meta.models.push(m);
    for (const c of session.meta.cwds) if (!out.meta.cwds.includes(c)) out.meta.cwds.push(c);
    out.corruptLines += session.warnings.corruptLines;
    out.unknownRecords += session.warnings.unknownRecords;
  });
  if (errors.length) throw new Error(errors.join('\n'));
  search.sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
  return { summary: out, search };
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
