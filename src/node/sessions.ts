import { stat } from 'node:fs/promises';
import os from 'node:os';
import type { AgentInfo, SessionDetail, SubagentDetail } from '../core/api.js';
import type { IndexEntry } from './index-store.js';
import { OpenSession } from './open.js';
import { fingerprint } from './scan.js';

/** Sessions kept in memory, so subagents expand quickly and "back" is instant. */
const KEEP = 3;

interface Held {
  print: string;
  session: Promise<OpenSession>;
}

/** Sessions that are being looked at. The least recently used ones are dropped. */
export class OpenSessions {
  private readonly held = new Map<string, Held>();

  private hold(file: string, next: Held): Held {
    this.held.delete(file);
    this.held.set(file, next);
    for (const old of this.held.keys()) {
      if (this.held.size <= KEEP) break;
      this.held.delete(old);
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

  /** The session as it is on disk now. */
  private async current(entry: IndexEntry): Promise<{ open: OpenSession; print: string }> {
    const { file } = entry;
    const print = await this.print(entry);
    const known = this.held.get(file.file);
    const held = this.hold(
      file.file,
      known?.print === print ? known : { print, session: OpenSession.open(file) },
    );
    return { open: await held.session, print };
  }

  async detail(key: string, entry: IndexEntry): Promise<SessionDetail> {
    const { open, print } = await this.current(entry);
    const stats = entry.summary?.subagents ?? {};
    const agents: Record<string, AgentInfo> = {};
    for (const [id, parent] of open.parents()) {
      agents[id] = { parent, stats: Object.hasOwn(stats, id) ? stats[id]! : null };
    }
    return { key, session: open.session, agents, home: os.homedir(), print };
  }

  /**
   * Steps of one subagent. Uses the session as it was opened, even when the log
   * has grown since: the page still shows that version.
   */
  async subagent(entry: IndexEntry, id: string): Promise<SubagentDetail> {
    const known = this.held.get(entry.file.file);
    const open = known
      ? await this.hold(entry.file.file, known).session
      : (await this.current(entry)).open;
    return { steps: await open.subagentSteps(id) };
  }
}
