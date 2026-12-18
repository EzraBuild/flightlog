import { parentPort } from 'node:worker_threads';
import { buildExport, type ExportJob, type ExportReply } from './export.js';

parentPort?.once('message', async ({ file, opts, files }: ExportJob) => {
  let reply: ExportReply;
  try {
    reply = { result: await buildExport(file, opts, files) };
  } catch (err) {
    reply = { error: (err as Error).message };
  }
  parentPort?.postMessage(reply);
});
