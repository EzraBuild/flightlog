import type { ToolCategory } from '../model.js';
import { relativeTo } from '../paths.js';
import { firstLine, isRecord, str } from './common.js';

export interface ToolInfo {
  category: ToolCategory;
  title: string;
  /** Files read or searched by the call, for the file tree. */
  readPaths?: string[];
}

const pick = (input: unknown, ...keys: string[]): string | undefined => {
  if (!isRecord(input)) return undefined;
  for (const k of keys) {
    const v = str(input[k]);
    if (v !== undefined && v !== '') return v;
  }
  return undefined;
};

/** Turn an argv-style command into one shell string, unwrapping `bash -lc "..."`. */
export function commandText(cmd: unknown): string {
  if (typeof cmd === 'string') return cmd;
  if (Array.isArray(cmd) && cmd.every((c) => typeof c === 'string')) {
    const parts = cmd as string[];
    const shell = (parts[0] ?? '').toLowerCase().replace(/\\/g, '/').split('/').pop() ?? '';
    if (
      parts.length === 3 &&
      /^(ba|z|)sh$|^pwsh(\.exe)?$|^powershell(\.exe)?$|^cmd(\.exe)?$/.test(shell) &&
      /^(-l?c|-command|\/c)$/i.test(parts[1] ?? '')
    ) {
      return parts[2] ?? '';
    }
    return parts.map((p) => (/\s/.test(p) ? JSON.stringify(p) : p)).join(' ');
  }
  return '';
}

function mcpTitle(name: string): string {
  // mcp__server__tool -> server: tool
  const parts = name.split('__').filter(Boolean);
  if (parts.length >= 3 && parts[0] === 'mcp') return `${parts[1]}: ${parts.slice(2).join('__')}`;
  return name;
}

/** Classify a Claude Code tool call and summarize it in one line. */
export function claudeToolInfo(name: string, input: unknown, cwd: string | null): ToolInfo {
  const path = pick(input, 'file_path', 'notebook_path', 'path');
  const rel = path ? relativeTo(path, cwd) : '';
  switch (name) {
    case 'Bash':
    case 'PowerShell':
    case 'BashOutput':
      return { category: 'bash', title: firstLine(pick(input, 'command') ?? name, 200) };
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { category: 'edit', title: rel || name };
    case 'Write':
      return { category: 'write', title: rel || name };
    case 'Read':
      return { category: 'read', title: rel || name, readPaths: path ? [path] : [] };
    case 'Grep':
    case 'Glob':
    case 'LS': {
      const pattern = pick(input, 'pattern') ?? '';
      const where = path ? ` in ${rel}` : '';
      return { category: 'search', title: `${pattern}${where}` || name };
    }
    case 'WebFetch':
      return { category: 'web', title: pick(input, 'url') ?? name };
    case 'WebSearch':
    case 'web_search':
      return { category: 'web', title: pick(input, 'query') ?? name };
    case 'Task':
    case 'Agent':
      return {
        category: 'agent',
        title: pick(input, 'description') ?? firstLine(pick(input, 'prompt') ?? name, 120),
      };
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
    case 'ExitPlanMode':
      return { category: 'todo', title: name === 'TodoWrite' ? 'Update todo list' : name };
    default:
      if (name.startsWith('mcp__')) return { category: 'mcp', title: mcpTitle(name) };
      return { category: 'other', title: name };
  }
}

/** Paths named in an apply_patch body, in order. */
export function patchPaths(patch: string): string[] {
  const out: string[] = [];
  const re = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm;
  for (const m of patch.matchAll(re)) out.push(m[1]!.trim());
  return out;
}

/** Classify a Codex tool call. */
export function codexToolInfo(name: string, input: unknown, cwd: string | null): ToolInfo {
  if (name === 'apply_patch') {
    const patch = typeof input === 'string' ? input : (pick(input, 'input', 'patch') ?? '');
    const paths = patchPaths(patch).map((p) => relativeTo(p, cwd));
    const title =
      paths.length === 0
        ? 'apply_patch'
        : paths[0] + (paths.length > 1 ? ` +${paths.length - 1} more` : '');
    return { category: 'edit', title };
  }
  if (
    [
      'shell',
      'shell_command',
      'exec_command',
      'local_shell',
      'container.exec',
      'unified_exec',
    ].includes(name)
  ) {
    const cmd = isRecord(input) ? (input.command ?? input.cmd) : input;
    return { category: 'bash', title: firstLine(commandText(cmd) || name, 200) };
  }
  if (name === 'update_plan') return { category: 'todo', title: 'Update plan' };
  if (name === 'view_image') {
    const p = pick(input, 'path') ?? '';
    return { category: 'read', title: p ? relativeTo(p, cwd) : name, readPaths: p ? [p] : [] };
  }
  if (name === 'web_search' || name === 'web_search_call') {
    return { category: 'web', title: pick(input, 'query') ?? 'Web search' };
  }
  if (name.includes('__') || name.startsWith('mcp'))
    return { category: 'mcp', title: mcpTitle(name) };
  return { category: 'other', title: name };
}

/** Classify a Gemini CLI tool call. */
export function geminiToolInfo(name: string, input: unknown, cwd: string | null): ToolInfo {
  const path = pick(input, 'file_path', 'absolute_path', 'path', 'dir_path');
  const rel = path ? relativeTo(path, cwd) : '';
  switch (name) {
    case 'run_shell_command':
      return { category: 'bash', title: firstLine(pick(input, 'command') ?? name, 200) };
    case 'replace':
    case 'edit':
      return { category: 'edit', title: rel || name };
    case 'write_file':
      return { category: 'write', title: rel || name };
    case 'read_file':
    case 'read_many_files':
      return { category: 'read', title: rel || name, readPaths: path ? [path] : [] };
    case 'glob':
    case 'grep_search':
    case 'search_file_content':
    case 'list_directory':
      return { category: 'search', title: pick(input, 'pattern') ?? (rel || name) };
    case 'web_fetch':
      return { category: 'web', title: firstLine(pick(input, 'prompt', 'url') ?? name) };
    case 'google_web_search':
      return { category: 'web', title: pick(input, 'query') ?? name };
    case 'write_todos':
      return { category: 'todo', title: 'Update todo list' };
    case 'invoke_agent':
      return { category: 'agent', title: firstLine(pick(input, 'description', 'prompt') ?? name) };
    default:
      if (name.includes('__')) return { category: 'mcp', title: mcpTitle(name) };
      return { category: 'other', title: name };
  }
}
