#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { VERSION } from '../core/version.js';
import { SessionIndex } from '../node/index-store.js';
import { openBrowser } from '../node/open-browser.js';
import { exportFiles } from '../node/export.js';
import { exportCommand } from './export-command.js';
import { hooksCommand } from './hooks-command.js';
import { claudeSettings } from '../node/hooks.js';
import { flightreelHome } from '../node/home.js';
import { startServer } from '../node/server.js';
import { accessKey, isKey } from '../node/access.js';

const DEFAULT_PORT = 4747;
/** When the default port is busy, try this many after it. */
const PORT_TRIES = 10;

const HELP = `Usage: flightreel [options]
       flightreel export <session> [options]
       flightreel hooks <install | uninstall | status>

See what your AI coding agent did. Reads the session logs of Claude Code, Codex
and Gemini CLI on this computer and shows them in your browser. Nothing is sent
anywhere.

Options:
  --port <n>     Port to use (default: ${DEFAULT_PORT}, or the next free one)
  --no-open      Do not open the browser
  -v, --version  Print the version
  -h, --help     Print this help

The page needs the link that is printed: its key keeps other accounts on this
computer out of your sessions. The key is kept in ~/.flightreel/token; set
FLIGHTREEL_TOKEN to use another one.

Run "flightreel export --help" to see how to save a session as one HTML file,
and "flightreel hooks" to also see the files that shell commands change.`;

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

const dist = path.dirname(fileURLToPath(import.meta.url));
const index = new SessionIndex({ workerFile: path.join(dist, 'worker.mjs') });

if (process.argv[2] === 'hooks') {
  const paths = {
    settings: claudeSettings(),
    home: flightreelHome(),
    script: path.join(dist, 'hook.mjs'),
  };
  process.exit(hooksCommand(process.argv.slice(3), paths));
}

if (process.argv[2] === 'export') {
  process.exit(await exportCommand(process.argv.slice(3), exportFiles(dist), index));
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

const viewerDir = path.join(dist, 'viewer');
const given = process.env.FLIGHTREEL_TOKEN;
if (given !== undefined && !isKey(given)) {
  fail('FLIGHTREEL_TOKEN must be 16 to 200 letters, digits, "-" or "_".', 2);
}
const key = given ?? (await accessKey(flightreelHome()));

async function start() {
  for (let i = 0; ; i++) {
    try {
      return await startServer({
        port: port + i,
        key,
        viewerDir,
        index,
        exportFiles: exportFiles(dist),
        searchWorker: path.join(dist, 'search-worker.mjs'),
      });
    } catch (err) {
      const busy = (err as NodeJS.ErrnoException).code === 'EADDRINUSE';
      if (busy && !asked && i < PORT_TRIES) continue;
      if (busy) fail(`port ${port + i} is in use. Choose another one with --port <n>.`, 1);
      fail(`could not start the server: ${(err as Error).message}`, 1);
    }
  }
}

const { url } = await start();
const link = `${url}/?token=${key}`;
console.log(`Flightreel is running at ${link}`);
console.log('Your logs stay on this computer. Press Ctrl+C to stop.');
if (!args['no-open'] && !(await openBrowser(link))) {
  console.log('Could not open your browser. Open the link above yourself.');
}
