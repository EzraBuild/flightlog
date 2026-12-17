import { parentPort } from 'node:worker_threads';
import type { SessionFile } from './discover.js';
import { scanOne, type ScanReply } from './pool.js';

parentPort?.on('message', async ({ id, file }: { id: number; file: SessionFile }) => {
  const reply: ScanReply = { id, result: await scanOne(file) };
  parentPort?.postMessage(reply);
});
