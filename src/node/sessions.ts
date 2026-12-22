import { stat } from 'node:fs/promises';
import os from 'node:os';
import type { AgentInfo, SessionChange, SessionDetail, SubagentDetail } from '../core/api.js';
import type { IndexEntry } from './index-store.js';
import { OpenSession } from './open.js';
import { fingerprint } from './scan.js';

/** Sessions kept in memory, so subagents expand quickly and "back" is instant. */
const KEEP = 3;

interface Held {
  print: string;
  session: Promise<OpenSession>;
}

/** The steps of the version last sent, as JSON, so the next answer can send only what changed. */
interface Sent {
  print: string;
  steps: string[];
}

/** Sessions that are being looked at. The least recently used ones are dropped. */
export class OpenSessions {
  private readonly held = new Map<string, Held>();
  private readonly sent = new Map<string, Sent>();

  private hold(file: string, next: Held): Held {
    this.held.delete(file);
    this.held.set(file, next);
    for (const old of this.held.keys()) {
      if (this.held.size <= KEEP) break;
      this.held.delete(old);
      this.sent.delete(old);
    }
    // A failed read can be tried again.
    next.session.catch(() => {
      if (this.held.get(file) === next) this.held.delete(file);
    });
    return next;
  }

  /** What the log is like now. The list may have seen it a while ago, and it can have grown since. */
  async print({ file }: IndexEntry): Promise<string> {
    const { size, mtimeMs } = await stat(file.file);
    return fingerprint({ ...file, size, mtimeMs });
  }

  /** The session as it is on disk now. A session that grew reads only what was added. */
  private async current(entry: IndexEntry): Promise<{ open: OpenSession; print: string }> {
    const { file } = entry;
    const print = await this.print(entry);
    const known = this.held.get(file.file);
    let next: Held;
    if (known?.print === print) next = known;
    else if (known) {
      const reopen = () => OpenSession.open(file);
      const session = known.session.then(
        async (open) => ((await open.grow()) ? open : reopen()),
        reopen,
      );
      next = { print, session };
    } else next = { print, session: OpenSession.open(file) };
    return { open: await this.hold(file.file, next).session, print };
  }

  private head(key: string, entry: IndexEntry, open: OpenSession, print: string) {
    const stats = entry.summary?.subagents ?? {};
    const agents: Record<string, AgentInfo> = {};
    for (const [id, parent] of open.parents()) {
      const info: AgentInfo = { parent, stats: Object.hasOwn(stats, id) ? stats[id]! : null };
      const p = open.agentPrint(id);
      if (p) info.print = p;
      agents[id] = info;
    }
    return { key, agents, home: os.homedir(), print };
  }

  async detail(key: string, entry: IndexEntry): Promise<SessionDetail> {
    const { open, print } = await this.current(entry);
    return { ...this.head(key, entry, open, print), session: open.session };
  }

  /**
   * The session as JSON for the page, or null when nothing changed since the
   * version \`since\` it has. When the page has the version sent last, only the
   * steps from the first one that differs are sent (a SessionChange).
   */
  async answer(key: string, entry: IndexEntry, since: string | null): Promise<string | null> {
    if (since !== null && since === (await this.print(entry))) return null;
    const { open, print } = await this.current(entry);
    if (since === print) return null;
    const { meta, warnings, steps } = open.session;
    const json = steps.map((s) => JSON.stringify(s));
    const last = this.sent.get(entry.file.file);
    this.sent.set(entry.file.file, { print, steps: json });
    const head = JSON.stringify(this.head(key, entry, open, print)).slice(0, -1);
    const parts = `"meta":${JSON.stringify(meta)},"warnings":${JSON.stringify(warnings)}`;
    if (since === null || last?.print !== since) {
      return `${head},"session":{${parts},"steps":[${json.join(',')}]}}`;
    }
    let from = 0;
    const same = Math.min(last.steps.length, json.length);
    while (from < same && last.steps[from] === json[from]) from++;
    const change: Omit<SessionChange['change'], 'meta' | 'warnings' | 'steps'> = {
      from,
      total: json.length,
    };
    const tail = json.slice(from).join(',');
    return `${head},"change":{${parts},"steps":[${tail}],${JSON.stringify(change).slice(1, -1)}}}`;
  }

  /**
   * Steps of one subagent, from the session as it is now: one that is still
   * running has grown since the page last asked.
   */
  async subagent(entry: IndexEntry, id: string): Promise<SubagentDetail> {
    const { open } = await this.current(entry);
    return { steps: await open.subagentSteps(id) };
  }
}
