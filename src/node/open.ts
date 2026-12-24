import { existsSync } from 'node:fs';
import { open as openFile, stat } from 'node:fs/promises';
import type { Session, Step, SubagentRun, ToolStep } from '../core/model.js';
import { ClaudeParser } from '../core/parse/claude.js';
import { CodexParser } from '../core/parse/codex.js';
import type { SeenRecords } from '../core/parse/common.js';
import {
  addSeen,
  AgentReaders,
  emptySeen,
  readAgent,
  type AgentJob,
  type AgentRead,
} from './agent-read.js';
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
  /** Size and time of the transcript, to tell when it changed. */
  print: string;
}

interface Loaded {
  steps: Step[];
  seen: SeenRecords;
}

/** Where reading the main log stopped, to read on from there when the agent adds to it. */
interface Reader {
  parser: ClaudeParser | CodexParser;
  bytes: number;
  lines: number;
  /** The last bytes read, to notice a log that was rewritten instead of added to. */
  tail: Buffer;
}

const TAIL = 64;

/**
 * A session opened for viewing. Only the main log is read at first; a subagent
 * is read when it is expanded. One real session has 20 MB of main log and
 * 5.3 GB of subagents, so reading everything up front is not an option.
 * When the agent adds to the log, only the new lines are read.
 */
export class OpenSession {
  private loaded = new Map<string, Promise<Loaded>>();
  /** Each step as JSON, made again only when the step is new or the parser changed it. */
  private readonly json = new WeakMap<Step, string>();
  private readonly starts = new Map<string, Promise<number | null>>();
  /** Transcripts read by workers for loadAll, not placed in the session yet. */
  private readonly ahead = new Map<string, AgentRead>();
  private growing: Promise<unknown> = Promise.resolve();
  /** Records of the main log, which forked subagents copy. Grows with the log. */
  private readonly mainSeen: SeenRecords | null;

  private constructor(
    private current: Session,
    private agents: Map<string, AgentFile>,
    private readonly file: SessionFile,
    private reader: Reader | null,
  ) {
    this.mainSeen = reader?.parser instanceof ClaudeParser ? reader.parser.seen : null;
  }

  /** The session as it was last read. */
  get session(): Session {
    return this.current;
  }

  static async open(f: SessionFile): Promise<OpenSession> {
    const whole = async () =>
      new OpenSession(
        await loadSession({ agent: f.agent, file: f.file, idHint: f.idHint }),
        new Map(),
        f,
        null,
      );
    if (f.agent === 'gemini') return whole();
    const opts = { file: f.file, ...(f.idHint ? { fallbackSessionId: f.idHint } : {}) };
    if (f.agent === 'codex') {
      const reader = await startReading(f.file, new CodexParser(opts));
      const open = new OpenSession(reader.parser.snapshot(), new Map(), f, reader);
      open.current = await open.build();
      return open;
    }

    const listed = await listAgents(f.file, new Map());
    // Older versions wrote no metadata, so parents are unknown until all is read.
    if (listed.some((a) => a.meta.missing)) return whole();
    const reader = await startReading(f.file, new ClaudeParser(opts));
    const agents = new Map(listed.map((a) => [a.id, a]));
    const open = new OpenSession(reader.parser.snapshot(), agents, f, reader);
    open.current = await open.build();
    return open;
  }

  /**
   * Read what the agent added since the last read, and list the subagents it
   * started. False when that can't be done (a log that is read whole, or one
   * that was rewritten): open the session again instead.
   */
  grow(): Promise<boolean> {
    const run = this.growing.then(() => this.readOn());
    this.growing = run.catch(() => {});
    return run;
  }

  private async readOn(): Promise<boolean> {
    const r = this.reader;
    if (!r) return false;
    try {
      const file = this.file.file;
      const { size } = await stat(file);
      const from = Math.max(0, r.bytes - TAIL);
      if (size < r.bytes || !(await bytesAt(file, from, r.bytes - from)).equals(r.tail)) {
        this.reader = null;
        return false;
      }
      if (size > r.bytes) {
        const read = await readLines(file, r.parser, r.bytes, Infinity, {
          completeOnly: true,
          firstLine: r.lines + 1,
        });
        r.bytes = read.bytes;
        r.lines = read.lines;
        r.tail = await bytesAt(file, Math.max(0, r.bytes - TAIL), Math.min(TAIL, r.bytes));
      }
      if (this.file.agent === 'claude-code') {
        // A subagent whose metadata is not written yet shows up on a later read.
        const listed = await listAgents(file, this.agents);
        this.agents = new Map(listed.filter((a) => !a.meta.missing).map((a) => [a.id, a]));
      }
      // Subagents are read again when asked for: they, or what they inherit, may have changed.
      this.loaded = new Map();
      this.current = await this.build();
      return true;
    } catch {
      // Lines may have been read in part: only a fresh start is safe now.
      this.reader = null;
      return false;
    }
  }

  /** The session from what the parser has read so far. */
  private async build(): Promise<Session> {
    for (const step of this.reader!.parser.takeTouched()) this.json.delete(step);
    const session = this.reader!.parser.snapshot();
    if (this.file.agent === 'claude-code') {
      attachSnapshots(session.steps, session.meta.sessionId, flightreelHome());
      await this.linkChildren(null, session.steps, session.warnings.notes);
    }
    return session;
  }

  /** The steps as JSON, to find what changed since the page's version. */
  stepJson(): string[] {
    return this.current.steps.map((step) => {
      let json = this.json.get(step);
      if (json === undefined) {
        json = JSON.stringify(step);
        this.json.set(step, json);
      }
      return json;
    });
  }

  /**
   * Load every subagent at any depth, in place. For exports, which need all of them.
   * With a built worker file, the transcripts are read in worker threads first; they
   * are still placed here one by one, in the same order as without. Says how many
   * transcripts the workers read.
   */
  async loadAll(workerFile?: string): Promise<{ inWorkers: number }> {
    const inWorkers =
      workerFile && this.mainSeen && existsSync(workerFile) ? await this.readAhead(workerFile) : 0;
    try {
      await this.loadSteps(this.current.steps);
    } finally {
      this.ahead.clear();
    }
    return { inWorkers };
  }

  private async loadSteps(steps: Step[]): Promise<void> {
    for (const s of steps) {
      if (s.kind !== 'tool' || !s.subagent?.unloaded) continue;
      s.subagent.steps = await this.subagentSteps(s.subagent.agentId);
      delete s.subagent.unloaded;
      this.json.delete(s);
      await this.loadSteps(s.subagent.steps);
    }
  }

  /**
   * Read the transcripts not loaded yet in worker threads, parents before children:
   * a subagent needs the records of its ancestors, since a fork copies them. One a
   * worker could not read is read here later, as without workers.
   */
  private async readAhead(workerFile: string): Promise<number> {
    const levels: AgentFile[][] = [];
    for (const a of this.agents.values()) {
      if (!this.loaded.has(a.id)) (levels[this.ancestors(a).length] ??= []).push(a);
    }
    const readers = new AgentReaders(workerFile, this.mainSeen!);
    let read = 0;
    try {
      for (const level of levels) {
        if (!level) continue;
        const ready: { agent: AgentFile; job: AgentJob }[] = [];
        for (const agent of level) {
          const ancestors = this.ancestors(agent);
          if (ancestors.some((a) => !this.ahead.has(a.id))) continue;
          const extra = ancestors.length ? emptySeen() : null;
          for (const a of ancestors) addSeen(extra!, this.ahead.get(a.id)!.seen);
          ready.push({ agent, job: { file: agent.file, agentId: agent.id, extra } });
        }
        // Largest first, so no big transcript starts last while the other workers wait.
        ready.sort((x, y) => sizeOf(y.agent) - sizeOf(x.agent));
        const reads = await readers.read(ready.map((r) => r.job));
        reads.forEach((r, i) => {
          if (r instanceof Error) return;
          this.ahead.set(ready[i]!.agent.id, r);
          read++;
        });
      }
    } finally {
      await readers.close();
    }
    return read;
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

  /** Changes whenever the transcript of the subagent does. */
  agentPrint(id: string): string | undefined {
    return this.agents.get(id)?.print;
  }

  private load(agent: AgentFile): Promise<Loaded> {
    const loaded = this.loaded;
    let p = loaded.get(agent.id);
    if (!p) {
      p = this.read(agent);
      loaded.set(agent.id, p);
      // A failed read can be tried again.
      p.catch(() => loaded.delete(agent.id));
    }
    return p;
  }

  private async read(agent: AgentFile): Promise<Loaded> {
    let read = this.ahead.get(agent.id);
    if (read) this.ahead.delete(agent.id);
    else {
      // Forks copy history from any ancestor, so those records must be known first.
      const ancestors = this.ancestors(agent);
      const extra = ancestors.length ? emptySeen() : null;
      for (const a of ancestors) addSeen(extra!, (await this.load(a)).seen);
      read = await readAgent({ file: agent.file, agentId: agent.id, extra }, this.mainSeen!);
    }
    const { steps, seen } = read;
    // The hook gives commands of subagents the session's own id.
    attachSnapshots(steps, this.current.meta.sessionId, flightreelHome());
    await this.linkChildren(agent.id, steps, this.current.warnings.notes);
    return { steps, seen };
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

  /**
   * Put a row for each subagent of `parent` on the step that started it. Steps
   * are replaced, not changed: the parser keeps its own for the lines to come.
   */
  private async linkChildren(parent: string | null, steps: Step[], notes: string[]): Promise<void> {
    const at = new Map<ToolStep, number>();
    steps.forEach((s, i) => s.kind === 'tool' && at.set(s, i));
    const tools = [...at.keys()];
    const byRef = new Map<string, ToolStep>();
    const byToolId = new Map(tools.map((t) => [t.toolId, t]));
    let missing = 0;
    for (const t of tools) {
      if (!t.subagent) continue;
      if (!this.agents.has(t.subagent.agentId)) missing++;
      else if (!byRef.has(t.subagent.agentId)) byRef.set(t.subagent.agentId, t);
    }
    const taken = new Set<ToolStep>();
    const lost: AgentFile[] = [];
    for (const a of this.agents.values()) {
      // One parent each, from metadata. A fork's log can start with the call that
      // launched it; without this check it would be listed inside itself, forever.
      if (this.parentOf(a) !== parent) continue;
      const ref = byRef.get(a.id);
      const named = byToolId.get(a.meta.toolUseId ?? '');
      const host = ref ?? (named && !named.subagent && !taken.has(named) ? named : undefined);
      if (!host) {
        lost.push(a);
        continue;
      }
      taken.add(host);
      steps[at.get(host)!] = {
        ...host,
        subagent: this.stub(a, host.title, ref ? 'result' : 'meta'),
      };
    }
    // Nothing names these: show them by start time, which needs their first record.
    const placed = await mapLimit(lost, 8, async (a) => ({ a, ts: await this.startOf(a) }));
    for (const { a, ts } of placed) {
      const step = unmatchedStep(a.id, a.meta, ts, []);
      step.subagent!.unloaded = true;
      if (parent) step.agentId = parent;
      insertByTime(steps, step);
    }
    const where = parent ? ` in subagent ${parent}` : '';
    if (missing) notes.push(`${missing} subagent transcript(s)${where} missing on disk.`);
    if (lost.length) {
      notes.push(
        `${lost.length} subagent run(s)${where} with no matching tool call. Shown by start time.`,
      );
    }
  }

  private startOf(a: AgentFile): Promise<number | null> {
    let p = this.starts.get(a.id);
    if (!p) {
      p = startTime(a.file);
      this.starts.set(a.id, p);
    }
    return p;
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

/** Bytes in a transcript when it was listed. */
const sizeOf = (a: AgentFile) => Number(a.print.split(':')[0]) || 0;

/** Read a log from the start, keeping the parser to read on later. */
async function startReading<P extends ClaudeParser | CodexParser>(
  file: string,
  parser: P,
): Promise<Reader & { parser: P }> {
  const read = await readLines(file, parser, 0, Infinity, { completeOnly: true });
  const tail = await bytesAt(file, Math.max(0, read.bytes - TAIL), Math.min(TAIL, read.bytes));
  return { parser, bytes: read.bytes, lines: read.lines, tail };
}

async function bytesAt(file: string, position: number, length: number): Promise<Buffer> {
  const handle = await openFile(file, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buf, 0, length, position);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** The subagents of a session. Metadata is written when a subagent starts, so known ones keep theirs. */
async function listAgents(
  sessionFile: string,
  known: ReadonlyMap<string, AgentFile>,
): Promise<AgentFile[]> {
  return mapLimit(await listSubagents(sessionFile), 16, async (s) => {
    const info = await stat(s.file).catch(() => null);
    const old = known.get(s.id);
    const meta = old?.meta ?? (await readMeta(s.file.replace(/\.jsonl$/, '.meta.json')));
    return { id: s.id, file: s.file, meta, print: info ? `${info.size}:${info.mtimeMs}` : '' };
  });
}

/** Time of the first event in a transcript. */
async function startTime(file: string): Promise<number | null> {
  const parser = new ClaudeParser({ file });
  const head = { push: (l: string, n: number) => parser.push(l, n) };
  await readLines(file, head, 0, 256 * 1024);
  return parser.finish().meta.startedAt;
}
