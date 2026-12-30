/**
 * Run the built CLI on made-up sessions: node e2e/server.ts <scenario> <port>
 *
 * - demo: 16 sessions from three agents
 * - empty: no logs at all
 * - trouble: demo plus a damaged log, an unreadable one, an unreadable folder, no cache and
 *   the log with every kind of record (tests/fixtures/claude/-home-dev-records)
 * - live: demo again, for tests that write to the logs
 */
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEMO_USER_HOME, demoFolders, writeDemoHome } from '../tests/support/demo-home.ts';
import { E2E_KEY } from './key.ts';

const [scenario = 'demo', port = '4790'] = process.argv.slice(2);
const root = mkdtempSync(path.join(os.tmpdir(), `flightreel-${scenario}-`));
const home = demoFolders(root);
let cache = path.join(root, '.flightreel');

if (scenario !== 'empty') writeDemoHome(root);
if (scenario === 'trouble') {
  const project = path.join(home.claude, 'projects', '-home-dev-acme-api');
  const record = (uuid: string, content: string) =>
    JSON.stringify({
      type: 'user',
      uuid,
      cwd: `${DEMO_USER_HOME}/acme-api`,
      timestamp: '2026-12-17T15:30:00.000Z',
      message: { role: 'user', content },
    });
  const damaged = [record('a', 'Session with damaged lines'), '{"type":"assis', '{{{'];
  writeFileSync(path.join(project, 'damaged.jsonl'), damaged.join('\n') + '\n');
  writeFileSync(path.join(project, 'locked.jsonl'), record('b', 'Session that cannot be read'));
  // A folder where a log file should be: reading it fails on every system.
  mkdirSync(path.join(project, 'locked', 'subagents', 'agent-1.jsonl'), { recursive: true });
  home.codex = path.join(root, 'codex-broken');
  mkdirSync(home.codex);
  writeFileSync(path.join(home.codex, 'sessions'), 'a file where the folder should be');
  cache = path.join(root, 'cache-is-a-file');
  writeFileSync(cache, '');
  const records = '../tests/fixtures/claude/-home-dev-records';
  cpSync(
    path.join(import.meta.dirname, records),
    path.join(home.claude, 'projects', path.basename(records)),
    {
      recursive: true,
    },
  );
}

Object.assign(process.env, {
  CLAUDE_CONFIG_DIR: home.claude,
  CODEX_HOME: home.codex,
  GEMINI_CLI_HOME: home.gemini,
  FLIGHTREEL_HOME: cache,
  FLIGHTREEL_TOKEN: E2E_KEY,
  // Show the log folders as ~/..., whoever runs this.
  HOME: root,
  USERPROFILE: root,
});
const cli = path.join(import.meta.dirname, '../dist/cli.mjs');
process.argv = [process.argv[0]!, cli, '--port', port, '--no-open'];
await import(pathToFileURL(cli).href);
