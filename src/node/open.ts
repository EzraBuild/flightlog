import type { Session, Step, SubagentRun, ToolStep } from '../core/model.js';
import { ClaudeParser } from '../core/parse/claude.js';
import type { SeenRecords } from '../core/parse/common.js';
import type { SessionFile } from './discover.js';
import { readLines } from './lines.js';
import { flightreelHome } from './home.js';
import { loadSession } from './load.js';
import { attachSnapshots } from './snapshots.js';
import {
  insertByTime,
  listSubagents,
  mapLimit,
  readMeta,
  unmatchedStep,
  type AgentMeta,
} from './subagents.js';

/** Asked for something that does not exist. */
export class NotFound extends Error {}

interface AgentFile {
  id: string;
  file: string;
  meta: AgentMeta;
}

interface Loaded {
  steps: Step[];
  seen: SeenRecords;
}

/**
 * A session opened for viewing. Only the main log is read at first; a subagent
 * is read when it is expanded. One real session has 20 MB of main log and
 * 5.3 GB of subagents, so reading everything up front is not an option.
 */
export class OpenSession {
  private readonly loaded = new Map<string, Promise<Loaded>>();

  private constructor(
    readonly session: Session,
    private readonly agents: Map<string, AgentFile>,
    private readonly mainSeen: SeenRecords | null,
  ) {}

  static async open(f: SessionFile): Promise<OpenSession> {
    const full = () => loadSession({ agent: f.agent, file: f.file, idHint: f.idHint });
    if (f.agent !== 'claude-code') return new OpenSession(await full(), new Map(), null);

    const listed = await mapLimit(await listSubagents(f.file), 16, async (s) => ({
      ...s,
      meta: await readMeta(s.file.replace(/\.jsonl$/, '.meta.json')),
    }));
    // Older versions wrote no metadata, so parents are unknown until all is read.
    if (listed.some((a) => a.meta.missing)) return new OpenSession(await full(), new Map(), null);

    const parser = new ClaudeParser({ file: f.file, fallbackSessionId: f.idHint });
    await readLines(f.file, parser);
    const session = parser.finish();
    attachSnapshots(session.steps, session.meta.sessionId, flightreelHome());
    const open = new OpenSession(session, new Map(listed.map((a) => [a.id, a])), parser.seen);
    await open.linkChildren(null, open.session.steps);
    return open;
  }

  /** Load every subagent at any depth, in place. For exports, which need all of them. */
  async loadAll(steps: Step[] = this.session.steps): Promise<void> {
    for (const s of steps) {
      if (s.kind !== 'tool' || !s.subagent?.unloaded) continue;
      s.subagent.steps = await this.subagentSteps(s.subagent.agentId);
      delete s.subagent.unloaded;
      await this.loadAll(s.subagent.steps);
    }
  }

  /** Steps of one subagent. Its own subagents are listed but not loaded. */
  async subagentSteps(id: string): Promise<Step[]> {
    const known = this.agents.get(id);
    if (!known) throw new NotFound(`No subagent ${id} in this session`);
    return (await this.load(known)).steps;
  }

  /** Every subagent that can be loaded, with the one that started it (null: the session itself). */
  parents(): Map<string, string | null> {
    return new Map([...this.agents.values()].map((a) => [a.id, this.parentOf(a)]));
  }

  private load(agent: AgentFile): Promise<Loaded> {
    let p = this.loaded.get(agent.id);
    if (!p) {
      p = this.read(agent);
      this.loaded.set(agent.id, p);
      // A failed read can be tried again.
      p.catch(() => this.loaded.delete(agent.id));
    }
    return p;
  }

  private async read(agent: AgentFile): Promise<Loaded> {
    // Forks copy history from any ancestor, so those records must be known first.
    const inherited: SeenRecords = {
      uuids: new Set(this.mainSeen!.uuids),
      messageIds: new Set(this.mainSeen!.messageIds),
      toolIds: new Set(this.mainSeen!.toolIds),
    };
    for (const a of this.ancestors(agent)) {
      const { seen } = await this.load(a);
      for (const v of seen.uuids) inherited.uuids.add(v);
      for (const v of seen.messageIds) inherited.messageIds.add(v);
      for (const v of seen.toolIds) inherited.toolIds.add(v);
    }
    const parser = new ClaudeParser({ file: agent.file, agentId: agent.id, inherited });
    await readLines(agent.file, parser);
    const { steps } = parser.finish();
    // The hook gives commands of subagents the session's own id.
    attachSnapshots(steps, this.session.meta.sessionId, flightreelHome());
    await this.linkChildren(agent.id, steps);
    return { steps, seen: parser.seen };
  }

  /** Parents of an agent, outermost first. Empty for agents started by the main session. */
  private ancestors(agent: AgentFile): AgentFile[] {
    const out: AgentFile[] = [];
    const visited = new Set([agent.id]);
    let cur = this.agents.get(agent.meta.parentAgentId ?? '');
    while (cur && !visited.has(cur.id)) {
      visited.add(cur.id);
      out.unshift(cur);
      cur = this.agents.get(cur.meta.parentAgentId ?? '');
    }
    return cur ? [] : out; // `cur` left over means a cycle: treat as top level.
  }

  private parentOf(agent: AgentFile): string | null {
    return this.ancestors(agent).at(-1)?.id ?? null;
  }

  /** Put a row for each subagent of `parent` on the step that started it. */
  private async linkChildren(parent: string | null, steps: Step[]): Promise<void> {
    const tools = steps.filter((s): s is ToolStep => s.kind === 'tool');
    const byRef = new Map<string, ToolStep>();
    const byToolId = new Map(tools.map((t) => [t.toolId, t]));
    let missing = 0;
    for (const t of tools) {
      if (!t.subagent) continue;
      if (!this.agents.has(t.subagent.agentId)) missing++;
      else if (!byRef.has(t.subagent.agentId)) byRef.set(t.subagent.agentId, t);
    }
    const lost: AgentFile[] = [];
    for (const a of this.agents.values()) {
      // One parent each, from metadata. A fork's log can start with the call that
      // launched it; without this check it would be listed inside itself, forever.
      if (this.parentOf(a) !== parent) continue;
      const ref = byRef.get(a.id);
      const named = byToolId.get(a.meta.toolUseId ?? '');
      const host = ref ?? (named && !named.subagent ? named : undefined);
      if (host) host.subagent = this.stub(a, host.title, ref ? 'result' : 'meta');
      else lost.push(a);
    }
    // Nothing names these: show them by start time, which needs their first record.
    const placed = await mapLimit(lost, 8, async (a) => ({ a, ts: await startTime(a.file) }));
    for (const { a, ts } of placed) {
      const step = unmatchedStep(a.id, a.meta, ts, []);
      step.subagent!.unloaded = true;
      if (parent) step.agentId = parent;
      insertByTime(steps, step);
    }
    const { notes } = this.session.warnings;
    const where = parent ? ` in subagent ${parent}` : '';
    if (missing) notes.push(`${missing} subagent transcript(s)${where} missing on disk.`);
    if (lost.length) {
      notes.push(
        `${lost.length} subagent run(s)${where} with no matching tool call. Shown by start time.`,
      );
    }
  }

  private stub(a: AgentFile, title: string, link: SubagentRun['link']): SubagentRun {
    const run: SubagentRun = {
      agentId: a.id,
      label: a.meta.description ?? title,
      steps: [],
      link,
      unloaded: true,
    };
    if (a.meta.agentType) run.agentType = a.meta.agentType;
    return run;
  }
}

/** Time of the first event in a transcript. */
async function startTime(file: string): Promise<number | null> {
  const parser = new ClaudeParser({ file });
  const head = { push: (l: string, n: number) => parser.push(l, n) };
  await readLines(file, head, 0, 256 * 1024);
  return parser.finish().meta.startedAt;
}
