import type { AgentInfo } from './api.js';
import type { Step, ToolStep } from './model.js';
import { normalizePath, relativeTo } from './paths.js';

/** Which files a session touched, and when. No UI in here. */

export interface Touch {
  /** Normalized path. */
  path: string;
  kind: 'read' | 'change';
  added: number;
  removed: number;
}

/** Subagents started by this one, directly or through others, with itself first. */
function family(id: string, children: Map<string, string[]>, out: string[] = []): string[] {
  out.push(id);
  for (const c of children.get(id) ?? []) if (!out.includes(c)) family(c, children, out);
  return out;
}

const touchesOfTool = (step: ToolStep, cwd: string | null): Touch[] => [
  ...step.changes.map((c) => ({
    path: normalizePath(c.path),
    kind: 'change' as const,
    added: c.added,
    removed: c.removed,
  })),
  ...(step.readPaths ?? [])
    .filter((p) => p !== '')
    .map((p) => ({ path: absolute(p, cwd), kind: 'read' as const, added: 0, removed: 0 })),
];

const absolute = (p: string, cwd: string | null): string => {
  const path = normalizePath(p);
  return path.startsWith('/') || /^[A-Z]:\//.test(path) || !cwd
    ? path
    : `${normalizePath(cwd)}/${path}`;
};

/**
 * Says which files a step touched. What a subagent changed counts for the step
 * that started it, also when the subagent's own steps are not loaded.
 */
export function touchFinder(
  agents: Record<string, AgentInfo>,
  cwd: string | null,
): (step: Step) => Touch[] {
  const children = new Map<string, string[]>();
  for (const [id, { parent }] of Object.entries(agents)) {
    if (parent !== null) children.set(parent, [...(children.get(parent) ?? []), id]);
  }
  const ofStep = (step: Step): Touch[] => {
    if (step.kind !== 'tool') return [];
    const own = touchesOfTool(step, cwd);
    const sub = step.subagent;
    if (!sub) return own;
    if (!sub.unloaded) return [...own, ...sub.steps.flatMap(ofStep)];
    const changed = family(sub.agentId, children).flatMap((id) =>
      Object.entries(agents[id]?.stats?.files ?? {}).map(([path, c]) => ({
        path: normalizePath(path),
        kind: 'change' as const,
        ...c,
      })),
    );
    return [...own, ...changed];
  };
  return ofStep;
}

export interface FileState {
  added: number;
  removed: number;
  changes: number;
  reads: number;
  /** Index of the last step that touched the file. */
  last: number;
}

/** Every file touched by steps 0 to `upTo`, with its running counts. */
export function filesAt(touches: readonly Touch[][], upTo: number): Map<string, FileState> {
  const out = new Map<string, FileState>();
  for (let i = 0; i <= upTo && i < touches.length; i++) {
    for (const t of touches[i]!) {
      const f = out.get(t.path) ?? { added: 0, removed: 0, changes: 0, reads: 0, last: i };
      f.added += t.added;
      f.removed += t.removed;
      if (t.kind === 'change') f.changes++;
      else f.reads++;
      f.last = i;
      out.set(t.path, f);
    }
  }
  return out;
}

export interface TreeNode {
  /** Folder names joined when there is nothing else in them: `src/db/queries`. */
  name: string;
  /** Full path of a file, or null for a folder. */
  path: string | null;
  children: TreeNode[];
}

/** Files as folders, relative to the project. Files elsewhere keep their whole path. */
export function buildTree(
  paths: readonly string[],
  cwd: string | null,
  shorten: (path: string) => string = (p) => p,
): TreeNode[] {
  const root: TreeNode = { name: '', path: null, children: [] };
  for (const path of [...new Set(paths)].sort()) {
    const inside = relativeTo(path, cwd);
    const shown = inside === path ? shorten(path) : inside;
    const parts = shown.split('/');
    // An absolute path starts with an empty part, which would be a folder without a name.
    if (parts[0] === '' && parts.length > 1) parts.splice(0, 2, `/${parts[1]}`);
    let at = root;
    for (const name of parts.slice(0, -1)) {
      let next = at.children.find((c) => c.path === null && c.name === name);
      if (!next) at.children.push((next = { name, path: null, children: [] }));
      at = next;
    }
    at.children.push({ name: parts.at(-1)!, path, children: [] });
  }
  return tidy(root).children;
}

const isOutside = (n: TreeNode): boolean => /^(?:\/|~|[A-Z]:)/.test(n.name);

function tidy(node: TreeNode): TreeNode {
  const children = node.children.map(tidy).sort((a, b) => {
    // The project first, files elsewhere on the computer last.
    if (node.name === '' && isOutside(a) !== isOutside(b)) return isOutside(a) ? 1 : -1;
    if ((a.path === null) !== (b.path === null)) return a.path === null ? -1 : 1;
    return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1;
  });
  const [only] = children;
  if (node.name !== '' && node.path === null && children.length === 1 && only!.path === null) {
    return { ...only!, name: `${node.name}/${only!.name}` };
  }
  return { ...node, children };
}
