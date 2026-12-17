#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { VERSION } from '../core/version.js';
import { startServer } from '../node/server.js';

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: process.env.FLIGHTREEL_PORT || '4747' },
    'no-open': { type: 'boolean', default: false },
    version: { type: 'boolean', short: 'v', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
  allowPositionals: true,
});

if (values.version) {
  console.log(VERSION);
  process.exit(0);
}
if (values.help) {
  console.log('Usage: flightreel [--port <n>] [--no-open]');
  process.exit(0);
}

const viewerDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'viewer');
const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`flightreel: invalid port "${values.port}"`);
  process.exit(2);
}

try {
  const { url } = await startServer({ port, viewerDir });
  console.log(`Flightreel is running at ${url}`);
} catch (err) {
  console.error(`flightreel: could not start the server: ${(err as Error).message}`);
  process.exit(1);
}
