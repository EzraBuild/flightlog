import { parentPort, workerData } from 'node:worker_threads';
import type { SeenRecords } from '../core/parse/common.js';
import { readAgent, type AgentJob } from './agent-read.js';

const { main } = workerData as { main: SeenRecords };

parentPort?.on('message', async ({ id, job }: { id: number; job: AgentJob }) => {
  try {
    parentPort?.postMessage({ id, read: await readAgent(job, main) });
  } catch (err) {
    parentPort?.postMessage({ id, error: (err as Error).message });
  }
});
