#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { VERSION } from '../core/version.js';
import { SessionIndex } from '../node/index-store.js';
import { openBrowser } from '../node/open-browser.js';
import { startServer } from '../node/server.js';

const DEFAULT_PORT = 4747;
/** When the default port is busy, try this many after it. */
const PORT_TRIES = 10;

const HELP = `Usage: flightreel [options]

See what your AI coding agent did. Reads the session logs of Claude Code, Codex
and Gemini CLI on this computer and shows them in your browser. Nothing is sent
anywhere.

Options:
  --port <n>     Port to use (default: ${DEFAULT_PORT}, or the next free one)
  --no-open      Do not open the browser
  -v, --version  Print the version
  -h, --help     Print this help`;

function fail(message: string, code: number): never {
  console.error(`flightreel: ${message}`);
  process.exit(code);
}

function readArgs() {
  try {
    return parseArgs({
      options: {
        port: { type: 'string' },
        'no-open': { type: 'boolean', default: false },
        version: { type: 'boolean', short: 'v', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    }).values;
  } catch (err) {
    return fail(`${(err as Error).message}\n\n${HELP}`, 2);
  }
}

const args = readArgs();
if (args.version) {
  console.log(VERSION);
  process.exit(0);
}
if (args.help) {
  console.log(HELP);
  process.exit(0);
}

const asked = args.port ?? process.env.FLIGHTREEL_PORT;
const port = asked ? Number(asked) : DEFAULT_PORT;
if (!Number.isInteger(port) || port < 0 || port > 65535) fail(`invalid port "${asked}"`, 2);

const dist = path.dirname(fileURLToPath(import.meta.url));
const index = new SessionIndex({ workerFile: path.join(dist, 'worker.mjs') });
const viewerDir = path.join(dist, 'viewer');

async function start() {
  for (let i = 0; ; i++) {
    try {
      return await startServer({ port: port + i, viewerDir, index });
    } catch (err) {
      const busy = (err as NodeJS.ErrnoException).code === 'EADDRINUSE';
      if (busy && !asked && i < PORT_TRIES) continue;
      if (busy) fail(`port ${port + i} is in use. Choose another one with --port <n>.`, 1);
      fail(`could not start the server: ${(err as Error).message}`, 1);
    }
  }
}

const { url } = await start();
console.log(`Flightreel is running at ${url}`);
console.log('Your logs stay on this computer. Press Ctrl+C to stop.');
// Start looking for sessions right away; the page shows errors, if there are any.
index.open().then(
  () => index.refresh(),
  () => {},
);
if (!args['no-open'] && !(await openBrowser(url))) {
  console.log('Could not open your browser. Open the address above yourself.');
}
