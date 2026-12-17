import { existsSync, type Dirent } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AgentKind } from '../core/model.js';

export interface SessionFile {
  agent: AgentKind;
  file: string;
  size: number;
  mtimeMs: number;
  /** Session id from the file name, used until the log says otherwise. */
  idHint: string;
}

export interface AgentRoots {
  claude: string;
  codex: string;
  gemini: string;
}

/** Where each agent keeps its logs, honoring the agents' own env overrides. */
export function agentRoots(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): AgentRoots {
  return {
    claude: path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'projects'),
    codex: path.join(env.CODEX_HOME || path.join(home, '.codex'), 'sessions'),
    gemini: path.join(
      env.GEMINI_CLI_HOME ? path.join(env.GEMINI_CLI_HOME, '.gemini') : path.join(home, '.gemini'),
      'tmp',
    ),
  };
}

/** A folder that exists but could not be read. */
export interface FolderProblem {
  agent: AgentKind;
  dir: string;
  message: string;
}

type List = (dir: string) => Promise<Dirent[]>;

/** Lists folders. A missing folder is empty; an unreadable one is reported. */
const lister =
  (agent: AgentKind, onProblem?: (p: FolderProblem) => void): List =>
  async (dir) => {
    try {
      return await readdir(dir, { withFileTypes: true });
    } catch (err) {
      const { code, message } = err as NodeJS.ErrnoException;
      if (code !== 'ENOENT') onProblem?.({ agent, dir, message });
      return [];
    }
  };

async function fileInfo(
  agent: AgentKind,
  file: string,
  idHint: string,
): Promise<SessionFile | null> {
  try {
    const st = await stat(file);
    if (!st.isFile() || st.size === 0) return null;
    return { agent, file, size: st.size, mtimeMs: st.mtimeMs, idHint };
  } catch {
    return null;
  }
}

/** Claude Code: <root>/<project>/<session>.jsonl (subagents live in <session>/subagents/). */
async function claudeFiles(root: string, entries: List): Promise<SessionFile[]> {
  const out: Promise<SessionFile | null>[] = [];
  for (const proj of await entries(root)) {
    if (!proj.isDirectory()) continue;
    const dir = path.join(root, proj.name);
    for (const f of await entries(dir)) {
      if (f.isFile() && f.name.endsWith('.jsonl')) {
        out.push(
          fileInfo('claude-code', path.join(dir, f.name), f.name.slice(0, -'.jsonl'.length)),
        );
      }
    }
  }
  return (await Promise.all(out)).filter((f): f is SessionFile => f !== null);
}

/** Codex: <root>/YYYY/MM/DD/rollout-<time>-<uuid>.jsonl */
async function codexFiles(root: string, entries: List): Promise<SessionFile[]> {
  const out: Promise<SessionFile | null>[] = [];
  const walk = async (dir: string, depth: number) => {
    for (const e of await entries(dir)) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth < 4) await walk(p, depth + 1);
      else if (e.isFile() && /^rollout-.*\.jsonl$/.test(e.name)) {
        const m = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(
          e.name,
        );
        out.push(fileInfo('codex', p, m ? m[1]! : e.name));
      }
    }
  };
  await walk(root, 0);
  return (await Promise.all(out)).filter((f): f is SessionFile => f !== null);
}

/** Gemini CLI: <root>/<project>/chats/session-*.json[l] (subagents in chats/<parent>/). */
async function geminiFiles(root: string, entries: List): Promise<SessionFile[]> {
  const out: Promise<SessionFile | null>[] = [];
  for (const proj of await entries(root)) {
    if (!proj.isDirectory()) continue;
    const chats = path.join(root, proj.name, 'chats');
    for (const f of await entries(chats)) {
      if (f.isFile() && /^session-.*\.jsonl?$/.test(f.name)) {
        out.push(fileInfo('gemini', path.join(chats, f.name), f.name.replace(/\.jsonl?$/, '')));
      }
    }
  }
  return (await Promise.all(out)).filter((f): f is SessionFile => f !== null);
}

export async function discoverSessions(
  roots: AgentRoots = agentRoots(),
  onProblem?: (p: FolderProblem) => void,
): Promise<SessionFile[]> {
  const [c, x, g] = await Promise.all([
    claudeFiles(roots.claude, lister('claude-code', onProblem)),
    codexFiles(roots.codex, lister('codex', onProblem)),
    geminiFiles(roots.gemini, lister('gemini', onProblem)),
  ]);
  return [...c, ...x, ...g].sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export function rootsExist(roots: AgentRoots = agentRoots()): Record<keyof AgentRoots, boolean> {
  return {
    claude: existsSync(roots.claude),
    codex: existsSync(roots.codex),
    gemini: existsSync(roots.gemini),
  };
}
