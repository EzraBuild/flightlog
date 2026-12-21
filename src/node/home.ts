import os from 'node:os';
import path from 'node:path';

/** Flightreel's own folder: the cache of the list, and snapshots from the hook. */
export const flightreelHome = (env: NodeJS.ProcessEnv = process.env): string =>
  env.FLIGHTREEL_HOME || path.join(os.homedir(), '.flightreel');
