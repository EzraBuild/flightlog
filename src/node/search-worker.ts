import { parentPort } from 'node:worker_threads';
import { searchFile, type SearchJob, type SearchReply } from './search.js';

parentPort?.on('message', async ({ id, file, query, kind }: SearchJob & { id: number }) => {
  let reply: SearchReply;
  try {
    reply = { id, found: await searchFile(file, query, kind) };
  } catch (err) {
    reply = { id, error: (err as Error).message };
  }
  parentPort?.postMessage(reply);
});
