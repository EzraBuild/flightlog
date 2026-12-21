import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Adds and removes Flightreel's snapshot hooks in Claude Code's user settings.
 * Changes the settings only when asked, keeps a backup first, and touches no
 * other setting.
 */

export interface HookPaths {
  /** Claude Code's user settings file. */
  settings: string;
  /** Flightreel's own folder; the hook script is copied to hooks/snapshot.mjs in it. */
  home: string;
  /** The built hook script that is copied there. */
  script: string;
}

export const claudeSettings = (env: NodeJS.ProcessEnv = process.env): string =>
  path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');

const EVENTS = ['PreToolUse', 'PostToolUse'] as const;

interface Handler {
  type?: string;
  command?: string;
  [key: string]: unknown;
}
interface Group {
  matcher?: string;
  hooks?: Handler[];
  [key: string]: unknown;
}
type Settings = Record<string, unknown> & { hooks?: Record<string, Group[] | undefined> };

const installedScript = (home: string) => path.join(home, 'hooks', 'snapshot.mjs');
/** Forward slashes and quotes: the same command works in bash, sh and PowerShell. */
const commandFor = (home: string) => `node "${installedScript(home).replaceAll('\\', '/')}"`;
const isOurs = (h: Handler, home: string) =>
  typeof h.command === 'string' &&
  h.command.replaceAll('\\', '/').includes(installedScript(home).replaceAll('\\', '/'));

function read(file: string): Settings {
  if (!existsSync(file)) return {};
  const text = readFileSync(file, 'utf8');
  if (!text.trim()) return {};
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON, so it was left as it is.`);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${file} does not hold a settings object, so it was left as it is.`);
  }
  return value as Settings;
}

/** Back the file up, then replace it in one step, so a crash never leaves half a file. */
function write(file: string, settings: Settings): string | null {
  mkdirSync(path.dirname(file), { recursive: true });
  let backup: string | null = null;
  if (existsSync(file)) {
    backup = `${file}.flightreel-backup`;
    copyFileSync(file, backup);
  }
  const temp = `${file}.flightreel-${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(settings, null, 2) + '\n');
  renameSync(temp, file);
  return backup;
}

export function hooksInstalled(paths: HookPaths): boolean {
  const settings = read(paths.settings);
  return EVENTS.every((e) =>
    (settings.hooks?.[e] ?? []).some((g) => (g.hooks ?? []).some((h) => isOurs(h, paths.home))),
  );
}

export interface Change {
  changed: boolean;
  backup: string | null;
}

export function installHooks(paths: HookPaths): Change {
  const settings = read(paths.settings);
  mkdirSync(path.join(paths.home, 'hooks'), { recursive: true });
  // Always copy: a newer Flightreel brings a newer script.
  copyFileSync(paths.script, installedScript(paths.home));
  if (hooksInstalled(paths)) return { changed: false, backup: null };
  const hooks = (settings.hooks ??= {});
  for (const event of EVENTS) {
    const groups = (hooks[event] ??= []);
    groups.push({
      matcher: 'Bash',
      hooks: [{ type: 'command', command: commandFor(paths.home), timeout: 30 }],
    });
  }
  return { changed: true, backup: write(paths.settings, settings) };
}

export function uninstallHooks(paths: HookPaths): Change {
  const settings = read(paths.settings);
  const hooks = settings.hooks;
  if (!hooks) return { changed: false, backup: null };
  let changed = false;
  for (const event of EVENTS) {
    const groups = hooks[event];
    if (!groups) continue;
    const kept: Group[] = [];
    for (const group of groups) {
      const handlers = (group.hooks ?? []).filter((h) => !isOurs(h, paths.home));
      if (handlers.length !== (group.hooks ?? []).length) changed = true;
      if (handlers.length > 0) kept.push({ ...group, hooks: handlers });
    }
    if (kept.length) hooks[event] = kept;
    else delete hooks[event];
  }
  if (!changed) return { changed: false, backup: null };
  if (Object.keys(hooks).length === 0) delete settings.hooks;
  return { changed: true, backup: write(paths.settings, settings) };
}

/** Sessions with snapshots, and how many commands changed files. */
export function snapshotCounts(home: string): { sessions: number; commands: number } {
  const dir = path.join(home, 'snapshots');
  if (!existsSync(dir)) return { sessions: 0, commands: 0 };
  let sessions = 0;
  let commands = 0;
  for (const s of readdirSync(dir)) {
    const files = readdirSync(path.join(dir, s)).filter(
      (f) => f.endsWith('.json') && !f.endsWith('.pre.json'),
    );
    if (files.length) sessions++;
    commands += files.length;
  }
  return { sessions, commands };
}
