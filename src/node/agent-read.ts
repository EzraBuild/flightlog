import os from 'node:os';
import { Worker } from 'node:worker_threads';
import type { Step } from '../core/model.js';
import { ClaudeParser } from '../core/parse/claude.js';
import type { SeenRecords } from '../core/parse/common.js';
import { readLines } from './lines.js';

/** One subagent transcript to read. */
export interface AgentJob {
  file: string;
  agentId: string;
  /** Records its ancestors saw, on top of the main log's: a fork copies them. */
  extra: SeenRecords | null;
}

/** A transcript as read, before it is placed in the session. */
export interface AgentRead {
  steps: Step[];
  seen: SeenRecords;
}

export const emptySeen = (): SeenRecords => ({
  uuids: new Set(),
  messageIds: new Set(),
  toolIds: new Set(),
});

/** Add the records of `from` to `to`. */
export function addSeen(to: SeenRecords, from: SeenRecords): SeenRecords {
  for (const v of from.uuids) to.uuids.add(v);
  for (const v of from.messageIds) to.messageIds.add(v);
  for (const v of from.toolIds) to.toolIds.add(v);
  return to;
}

/** Read one subagent transcript. `main` holds the records of the main log. */
export async function readAgent(job: AgentJob, main: SeenRecords): Promise<AgentRead> {
  const inherited = addSeen(emptySeen(), main);
  if (job.extra) addSeen(inherited, job.extra);
  const parser = new ClaudeParser({ file: job.file, agentId: job.agentId, inherited });
  await readLines(job.file, parser);
  const { steps } = parser.finish();
  return { steps, seen: parser.seen };
}

type Reply = { id: number; read: AgentRead } | { id: number; error: string };

/** One core stays free for the server and the browser. */
const defaultSize = () => Math.max(1, Math.min(8, os.availableParallelism() - 1));

/**
 * Worker threads that read transcripts, several at a time. They stay up between
 * calls, so a session read level by level starts them once. Each worker gets the
 * main log's records once. A transcript a worker could not read, or whose worker
 * crashed, comes back as an Error; the others are not affected.
 */
export class AgentReaders {
  private readonly slots: (Worker | null)[];

  constructor(
    private readonly workerFile: string,
    private readonly main: SeenRecords,
    size = defaultSize(),
  ) {
    this.slots = Array.from({ length: size }, () => null);
  }

  async read(jobs: readonly AgentJob[]): Promise<(AgentRead | Error)[]> {
    const out: (AgentRead | Error)[] = new Array<AgentRead | Error>(jobs.length);
    let next = 0;
    const run = async (slot: number) => {
      while (next < jobs.length) {
        const id = next++;
        const w = (this.slots[slot] ??= new Worker(this.workerFile, {
          workerData: { main: this.main },
        }));
        out[id] = await new Promise<AgentRead | Error>((resolve) => {
          // Remove only our own listeners: Node uses others to deliver messages.
          const onMessage = (m: Reply) => done('read' in m ? m.read : new Error(m.error), false);
          const onError = (err: Error) => done(err, true);
          const onExit = (code: number) =>
            done(new Error(`Reader stopped (exit code ${code})`), true);
          const done = (r: AgentRead | Error, dead: boolean) => {
            w.off('message', onMessage).off('error', onError).off('exit', onExit);
            if (dead) this.slots[slot] = null;
            resolve(r);
          };
          w.on('message', onMessage).on('error', onError).on('exit', onExit);
          w.postMessage({ id, job: jobs[id] });
        });
      }
    };
    await Promise.all(this.slots.slice(0, jobs.length).map((_, i) => run(i)));
    return out;
  }

  async close(): Promise<void> {
    await Promise.all(this.slots.splice(0).map((w) => w?.terminate()));
  }
}
