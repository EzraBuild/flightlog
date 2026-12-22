import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parsePatch } from 'diff';
import { changeFromHunks } from '../core/diff/hunks.js';
import type { FileChange, Hunk, Step } from '../core/model.js';
import type { Snapshot } from '../hook/snapshot.js';

/**
 * Diffs of shell commands that the snapshot hook recorded, added to the steps of
 * a session. A command that changed files shows them like an edit does.
 */

function readSnapshots(home: string, sessionId: string): Map<string, Snapshot> {
  const dir = path.join(home, 'snapshots', sessionId);
  const out = new Map<string, Snapshot>();
  if (!sessionId || !existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json') || name.endsWith('.pre.json')) continue;
    try {
      const s = JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as Snapshot;
      if (s.version === 1 && typeof s.toolUseId === 'string') out.set(s.toolUseId, s);
    } catch {
      // A damaged snapshot only means one command shows no diff.
    }
  }
  return out;
}

const strip = (name: string | undefined) => (name ?? '').replace(/^[ab]\//, '');

/** Changes from git's own output: the patch when it was kept, line counts otherwise. */
export function snapshotChanges(s: Snapshot): FileChange[] {
  const root = s.root.replace(/\/+$/, '');
  const full = (p: string) => `${root}/${p}`;
  if (s.patch) {
    return parsePatch(s.patch).flatMap((p) => {
      const oldName = strip(p.oldFileName);
      const newName = strip(p.newFileName);
      if (!oldName && !newName) return [];
      const op =
        p.oldFileName === '/dev/null'
          ? 'create'
          : p.newFileName === '/dev/null'
            ? 'delete'
            : oldName !== newName
              ? 'rename'
              : 'modify';
      const name = op === 'delete' ? oldName : newName;
      const hunks = p.hunks as Hunk[];
      const extra: Partial<FileChange> = op === 'rename' ? { oldPath: full(oldName) } : {};
      // Binary files come without hunks.
      if (hunks.length === 0) extra.statsOnly = true;
      return [changeFromHunks(full(name), op, hunks, 'snapshot', extra)];
    });
  }
  return s.numstat
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [added, removed, file = ''] = line.split('\t');
      return {
        path: full(file),
        op: 'modify' as const,
        added: Number(added) || 0,
        removed: Number(removed) || 0,
        hunks: [],
        statsOnly: true,
        source: 'snapshot' as const,
      };
    });
}

/** Add recorded command diffs to the shell steps of a session and its loaded subagents. */
export function attachSnapshots(steps: Step[], sessionId: string, home: string): void {
  const snapshots = readSnapshots(home, sessionId);
  if (snapshots.size === 0) return;
  // Steps are replaced, not changed: a parser that reads on keeps its own.
  const visit = (list: Step[]) => {
    list.forEach((step, i) => {
      if (step.kind !== 'tool') return;
      if (step.subagent) visit(step.subagent.steps);
      const s = step.category === 'bash' ? snapshots.get(step.toolId) : undefined;
      if (!s) return;
      const known = new Set(step.changes.map((c) => c.path.toLowerCase()));
      const added = snapshotChanges(s).filter((c) => !known.has(c.path.toLowerCase()));
      if (added.length) list[i] = { ...step, changes: [...step.changes, ...added] };
    });
  };
  visit(steps);
}
