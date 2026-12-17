import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Session, Step, SubagentRun, ToolStep } from '../core/model.js';
import { ClaudeParser } from '../core/parse/claude.js';
import { isRecord, num, str, type SeenRecords } from '../core/parse/common.js';
import { readLines } from './lines.js';

/**
 * Claude Code keeps every subagent of a session, at any depth, in
 * <session>/subagents/agent-<id>.jsonl with an agent-<id>.meta.json beside it.
 * We attach each transcript to the step that started it. A transcript we can't
 * match is still shown, placed by start time, never dropped.
 */

const PARALLEL_READS = 8;

export interface AgentMeta {
  toolUseId?: string;
  parentAgentId?: string;
  description?: string;
  agentType?: string;
  depth: number;
  /** No metadata file: written by an older version. */
  missing?: boolean;
}

export interface Agent {
  id: string;
  meta: AgentMeta;
  session: Session;
}

/** Run `fn` over items with a fixed number in flight. Keeps input order. */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export async function readMeta(file: string): Promise<AgentMeta> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    raw = null; // Older versions have no metadata file.
  }
  const m = isRecord(raw) ? raw : {};
  const meta: AgentMeta = { depth: num(m.spawnDepth) ?? 1 };
  if (raw === null) meta.missing = true;
  const toolUseId = str(m.toolUseId);
  const parentAgentId = str(m.parentAgentId);
  const description = str(m.description);
  const agentType = str(m.agentType);
  if (toolUseId) meta.toolUseId = toolUseId;
  if (parentAgentId) meta.parentAgentId = parentAgentId;
  if (description) meta.description = description;
  if (agentType) meta.agentType = agentType;
  return meta;
}

/** Insert a step by timestamp, after every step that started at or before it. */
export function insertByTime(steps: Step[], step: Step): void {
  const ts = step.ts;
  const at = ts === null ? -1 : steps.findIndex((s) => s.ts !== null && s.ts > ts);
  if (at === -1) steps.push(step);
  else steps.splice(at, 0, step);
}

/** A stand-in tool call for a subagent run that no logged call accounts for. */
export function unmatchedStep(
  id: string,
  meta: AgentMeta,
  ts: number | null,
  steps: Step[],
): ToolStep {
  const label = meta.description ?? meta.agentType ?? 'Subagent';
  const run: SubagentRun = { agentId: id, label, steps, link: 'unmatched' };
  if (meta.agentType) run.agentType = meta.agentType;
  return {
    kind: 'tool',
    id: `unmatched.${id}`,
    ts,
    toolId: meta.toolUseId ?? `subagent:${id}`,
    name: 'Agent',
    category: 'agent',
    title: label,
    input: { text: '' },
    status: 'ok',
    changes: [],
    subagent: run,
  };
}

export interface SubagentFile {
  id: string;
  file: string;
}

export const subagentDir = (sessionFile: string): string =>
  path.join(sessionFile.replace(/\.jsonl$/, ''), 'subagents');

/** Subagent transcripts of a Claude Code session, sorted by id. Empty when there are none. */
export async function listSubagents(sessionFile: string): Promise<SubagentFile[]> {
  const dir = subagentDir(sessionFile);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  return names
    .map((n) => /^agent-(.+)\.jsonl$/.exec(n)?.[1])
    .filter((id): id is string => id !== undefined)
    .sort()
    .map((id) => ({ id, file: path.join(dir, `agent-${id}.jsonl`) }));
}

/**
 * Parse every subagent transcript, parents before children (a fork starts with a
 * copy of its parent's records, which is skipped). Each one is handed to `visit`
 * and not kept, so callers decide what stays in memory.
 */
export async function readSubagents(
  sessionFile: string,
  mainSeen: SeenRecords,
  visit: (agent: Agent) => void,
): Promise<string[]> {
  const errors: string[] = [];
  const files = await listSubagents(sessionFile);
  const listed = await mapLimit(files, PARALLEL_READS, async (f) => ({
    ...f,
    meta: await readMeta(f.file.replace(/\.jsonl$/, '.meta.json')),
  }));
  const seen: SeenRecords = {
    uuids: new Set(mainSeen.uuids),
    messageIds: new Set(mainSeen.messageIds),
    toolIds: new Set(mainSeen.toolIds),
  };
  for (const depth of [...new Set(listed.map((l) => l.meta.depth))].sort((a, b) => a - b)) {
    const level = listed.filter((l) => l.meta.depth === depth);
    const owned = await mapLimit(level, PARALLEL_READS, async ({ id, file, meta }) => {
      const parser = new ClaudeParser({ file, agentId: id, inherited: seen });
      try {
        await readLines(file, parser);
      } catch (err) {
        errors.push(`Could not read subagent transcript ${id}: ${(err as Error).message}`);
      }
      visit({ id, meta, session: parser.finish() });
      return parser.seen;
    });
    // Only now: transcripts of one level are read side by side and must not affect each other.
    for (const o of owned) {
      for (const v of o.uuids) seen.uuids.add(v);
      for (const v of o.messageIds) seen.messageIds.add(v);
      for (const v of o.toolIds) seen.toolIds.add(v);
    }
  }
  return errors;
}

export async function attachClaudeSubagents(
  session: Session,
  mainSeen: SeenRecords,
): Promise<void> {
  const found: Agent[] = [];
  const errors = await readSubagents(session.meta.file, mainSeen, (a) => found.push(a));
  session.warnings.notes.push(...errors);
  // Files are read in parallel: sort so the result never depends on timing.
  found.sort((a, b) => a.meta.depth - b.meta.depth || (a.id < b.id ? -1 : 1));
  const agents = new Map(found.map((a) => [a.id, a]));

  // Index every tool step, with the transcript it belongs to (null = main session).
  const byToolId = new Map<string, { step: ToolStep; owner: string | null }>();
  const byAgentId = new Map<string, { step: ToolStep; owner: string | null }>();
  let missing = 0;
  const index = (steps: Step[], owner: string | null) => {
    for (const step of steps) {
      if (step.kind !== 'tool') continue;
      byToolId.set(step.toolId, { step, owner });
      const ref = step.subagent?.agentId;
      if (ref === undefined) continue;
      if (!agents.has(ref)) missing++;
      else if (!byAgentId.has(ref)) byAgentId.set(ref, { step, owner });
    }
  };
  index(session.steps, null);
  for (const a of agents.values()) index(a.session.steps, a.id);

  const parentOf = new Map<string, string | null>();
  /** True when following parents from `id` reaches the main session. */
  const reachesMain = (id: string): boolean => {
    const visited = new Set<string>();
    let cur: string | null | undefined = id;
    while (cur !== null) {
      if (cur === undefined || visited.has(cur)) return false;
      visited.add(cur);
      cur = parentOf.get(cur);
    }
    return true;
  };

  // Link every transcript to a step first, so the order of files never matters.
  const hosts = new Map<string, { step: ToolStep; link: SubagentRun['link'] }>();
  const taken = new Set<ToolStep>();
  for (const a of agents.values()) {
    const ref = byAgentId.get(a.id);
    const named = a.meta.toolUseId ? byToolId.get(a.meta.toolUseId) : undefined;
    const host =
      ref ?? (named && !agents.has(named.step.subagent?.agentId ?? '') ? named : undefined);
    if (!host || taken.has(host.step)) {
      const parent = a.meta.parentAgentId;
      parentOf.set(a.id, parent !== undefined && agents.has(parent) ? parent : null);
      continue;
    }
    taken.add(host.step);
    hosts.set(a.id, { step: host.step, link: ref ? 'result' : 'meta' });
    parentOf.set(a.id, host.owner);
  }

  let unmatched = 0;
  for (const a of agents.values()) {
    const host = hosts.get(a.id);
    if (host && reachesMain(a.id)) {
      host.step.subagent = makeRun(a, host.step.title, host.link);
      continue;
    }
    unmatched++;
    const parent = a.meta.parentAgentId ? agents.get(a.meta.parentAgentId) : undefined;
    parentOf.set(a.id, parent?.id ?? null);
    const target = parent && reachesMain(a.id) ? parent.session.steps : session.steps;
    if (target === session.steps) parentOf.set(a.id, null);
    const step = unmatchedStep(a.id, a.meta, a.session.meta.startedAt, a.session.steps);
    if (target !== session.steps && parent) step.agentId = parent.id;
    insertByTime(target, step);
  }

  for (const a of agents.values()) {
    const { meta, warnings } = a.session;
    for (const m of meta.models) {
      if (!session.meta.models.includes(m)) session.meta.models.push(m);
    }
    for (const c of meta.cwds) if (!session.meta.cwds.includes(c)) session.meta.cwds.push(c);
    session.warnings.corruptLines += warnings.corruptLines;
    session.warnings.unknownRecords += warnings.unknownRecords;
    session.warnings.orphanResults += warnings.orphanResults;
  }
  if (missing > 0) {
    session.warnings.notes.push(
      `${missing} subagent ${missing === 1 ? 'transcript is' : 'transcripts are'} missing on disk.`,
    );
  }
  if (unmatched > 0) {
    session.warnings.notes.push(
      `${unmatched} subagent ${unmatched === 1 ? 'run has' : 'runs have'} no matching tool call in the log. Shown by start time.`,
    );
  }
}

function makeRun(a: Agent, fallback: string, link: SubagentRun['link']): SubagentRun {
  const run: SubagentRun = {
    agentId: a.id,
    label: a.meta.description ?? fallback,
    steps: a.session.steps,
    link,
  };
  if (a.meta.agentType) run.agentType = a.meta.agentType;
  return run;
}
