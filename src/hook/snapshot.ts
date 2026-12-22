/**
 * Claude Code hook that records what shell commands change in a git repository.
 *
 * Installed by `flightreel hooks install` as a PreToolUse and a PostToolUse hook
 * for Bash. Before a command it writes the working tree as a git tree object;
 * after it, it does the same and saves the diff between the two for that tool
 * call. The trees are made with a temporary copy of the index, so the user's own
 * index, stash and branches are never touched. Unreachable objects are left for
 * git's own garbage collection.
 *
 * It must never get in the way of a session: it prints nothing and always exits
 * with 0. Problems go to a small log next to it.
 *
 * Uses only Node itself, so the installed copy runs on its own.
 */
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The patch of one command is kept up to this size; larger ones keep only line counts. */
const MAX_PATCH = 2 * 1024 * 1024;
const GIT_TIMEOUT_MS = 20_000;
const SAFE_ID = /^[\w-]{1,200}$/;
/** A "before" with no "after" this old belongs to a command that never ran (it was refused). */
const STALE_MS = 60 * 60_000;

interface HookInput {
  session_id?: string;
  cwd?: string;
  hook_event_name?: string;
  tool_name?: string;
  tool_use_id?: string;
  agent_id?: string;
}

export interface Snapshot {
  version: 1;
  toolUseId: string;
  agentId?: string;
  /** The repository's top folder, with forward slashes. */
  root: string;
  before: string;
  after: string;
  /** Unified diff of the command's changes, or empty when it was too large. */
  patch: string;
  /** Lines added and removed per file, from git; also when the patch is left out. */
  numstat: string;
  at: number;
}

/** Where Flightreel keeps its data: the folder above the one this script is in. */
const home = (): string => path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function git(args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  return execFileSync('git', args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  });
}

/** The working tree as a tree object, made with a copy of the index. */
function writeTree(cwd: string): { root: string; tree: string } | null {
  let root: string;
  try {
    root = git(['rev-parse', '--show-toplevel'], cwd).trim();
  } catch {
    return null; // Not a git repository: nothing to record.
  }
  const index = path.resolve(cwd, git(['rev-parse', '--git-path', 'index'], cwd).trim());
  const temp = path.join(os.tmpdir(), `flightreel-index-${process.pid}-${Date.now()}`);
  try {
    // Starting from the real index means only changed files are read again.
    if (existsSync(index)) copyFileSync(index, temp);
    const env = { ...process.env, GIT_INDEX_FILE: temp, GIT_OPTIONAL_LOCKS: '0' };
    git(['add', '--all', '--', '.'], root, env);
    return { root, tree: git(['write-tree'], root, env).trim() };
  } finally {
    rmSync(temp, { force: true });
    rmSync(`${temp}.lock`, { force: true });
  }
}

export function handle(input: HookInput, dir = home()): void {
  const { session_id: session, tool_use_id: toolUseId, cwd } = input;
  if (input.tool_name !== 'Bash' || !cwd || !session || !toolUseId) return;
  if (!SAFE_ID.test(session) || !SAFE_ID.test(toolUseId)) return;
  const folder = path.join(dir, 'snapshots', session);
  const pre = path.join(folder, `${toolUseId}.pre.json`);
  if (input.hook_event_name === 'PreToolUse') {
    const state = writeTree(cwd);
    if (!state) return;
    // Diffs of the user's code: other accounts on the computer must not read them.
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    removeStale(folder);
    writeFileSync(pre, JSON.stringify(state), { mode: 0o600 });
    return;
  }
  if (input.hook_event_name !== 'PostToolUse' || !existsSync(pre)) return;
  const before = JSON.parse(readFileSync(pre, 'utf8')) as { root: string; tree: string };
  rmSync(pre, { force: true });
  const after = writeTree(cwd);
  if (!after || after.root !== before.root || after.tree === before.tree) return;
  const range = [before.tree, after.tree];
  const numstat = git(['diff-tree', '-r', '-M', '--numstat', ...range], before.root);
  let patch = git(
    ['diff-tree', '-r', '-M', '-p', '--no-color', '--no-ext-diff', '--no-textconv', ...range],
    before.root,
  );
  if (patch.length > MAX_PATCH) patch = '';
  const snapshot: Snapshot = {
    version: 1,
    toolUseId,
    root: before.root.replaceAll('\\', '/'),
    before: before.tree,
    after: after.tree,
    patch,
    numstat,
    at: Date.now(),
  };
  if (input.agent_id) snapshot.agentId = input.agent_id;
  writeFileSync(path.join(folder, `${toolUseId}.json`), JSON.stringify(snapshot), {
    mode: 0o600,
  });
}

function removeStale(folder: string): void {
  const now = Date.now();
  for (const name of readdirSync(folder)) {
    if (!name.endsWith('.pre.json')) continue;
    const file = path.join(folder, name);
    if (now - statSync(file).mtimeMs > STALE_MS) rmSync(file, { force: true });
  }
}

/** Keep the log of problems small. */
function logProblem(err: unknown): void {
  try {
    const log = path.join(home(), 'hooks', 'problems.log');
    if (existsSync(log) && statSync(log).size > 256 * 1024) rmSync(log);
    appendFileSync(log, `${new Date().toISOString()} ${(err as Error)?.stack ?? String(err)}\n`);
  } catch {
    // Nowhere to write: stay quiet.
  }
}

async function main(): Promise<void> {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  handle(JSON.parse(text) as HookInput);
}

// Run when started as a hook, not when imported by tests.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
    .catch(logProblem)
    .finally(() => process.exit(0));
}
