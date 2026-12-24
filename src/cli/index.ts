#!/usr/bin/env node
// The entry point checks the Node.js version before loading anything else, so an older
// Node.js gets this message instead of the first error it happens to hit. npm only warns
// about `engines`, so `npx flightreel` on an old Node.js would otherwise run anyway.
import { MIN_NODE, tooOld } from './node-version.js';

if (tooOld(process.versions.node)) {
  console.error(
    `flightreel: needs Node.js ${MIN_NODE} or later, and this is Node.js ${process.versions.node}.\n` +
      'Install a newer Node.js from https://nodejs.org and run it again.',
  );
  process.exit(1);
}

await import('./main.js');
