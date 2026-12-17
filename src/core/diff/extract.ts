import type { FileChange, Hunk } from '../model.js';
import { isRecord, num, str } from '../parse/common.js';
import { normalizePath, resolveAgainst } from '../paths.js';
import { applyReplace, changeFromHunks, diffTexts, parseUnified } from './hunks.js';

/**
 * Turn tool calls into file changes (diffs). Sources, best first:
 * 1. a patch the agent itself recorded (exact line numbers),
 * 2. a diff we compute from the original file and the edit,
 * 3. a diff of the edit's old and new snippets (no line numbers).
 */

const absPath = (p: string, cwd: string | null) => normalizePath(resolveAgainst(p, cwd));

function toHunks(v: unknown): Hunk[] {
  if (!Array.isArray(v)) return [];
  const out: Hunk[] = [];
  for (const h of v) {
    if (!isRecord(h) || !Array.isArray(h.lines)) continue;
    out.push({
      oldStart: num(h.oldStart) ?? 0,
      oldLines: num(h.oldLines) ?? 0,
      newStart: num(h.newStart) ?? 0,
      newLines: num(h.newLines) ?? 0,
      lines: h.lines.filter((l): l is string => typeof l === 'string'),
    });
  }
  return out;
}

/** Diff of a snippet replacement when the file itself is unknown. */
function snippetChange(path: string, edits: { old: string; new: string }[]): FileChange {
  const hunks: Hunk[] = [];
  for (const e of edits) {
    const c = diffTexts(path, 'modify', e.old, e.new);
    if (c.statsOnly) return { ...c, noLineNumbers: true };
    for (const h of c.hunks) hunks.push({ ...h, oldStart: 0, newStart: 0 });
  }
  return changeFromHunks(path, 'modify', hunks, 'computed', { noLineNumbers: true });
}

interface EditSpec {
  old: string;
  new: string;
  all: boolean;
}

function editSpecs(name: string, input: Record<string, unknown>): EditSpec[] {
  if (name === 'MultiEdit' && Array.isArray(input.edits)) {
    return input.edits.filter(isRecord).map((e) => ({
      old: str(e.old_string) ?? '',
      new: str(e.new_string) ?? '',
      all: e.replace_all === true,
    }));
  }
  return [
    {
      old: str(input.old_string) ?? str(input.old_str) ?? '',
      new: str(input.new_string) ?? str(input.new_str) ?? '',
      all: input.replace_all === true,
    },
  ];
}

/** Claude Code: Edit, MultiEdit, Write, NotebookEdit, and Bash results with `bashEditDiff`. */
export function claudeChanges(
  name: string,
  rawInput: unknown,
  result: unknown,
  cwd: string | null,
): FileChange[] {
  const input = isRecord(rawInput) ? rawInput : {};
  const r = isRecord(result) ? result : {};
  const filePath =
    str(r.filePath) ?? str(input.file_path) ?? str(input.notebook_path) ?? str(input.path);

  if (name === 'Bash' || name === 'PowerShell') {
    const bed = isRecord(r.bashEditDiff) ? r.bashEditDiff : undefined;
    if (!bed) return [];
    const out: FileChange[] = [];
    const seen = new Set<string>();
    for (const f of Array.isArray(bed.files) ? bed.files : []) {
      if (!isRecord(f) || typeof f.filePath !== 'string') continue;
      const p = absPath(f.filePath, cwd);
      seen.add(p);
      out.push(changeFromHunks(p, 'modify', toHunks(f.hunks), 'reported'));
    }
    for (const f of Array.isArray(bed.changedFiles) ? bed.changedFiles : []) {
      if (typeof f !== 'string') continue;
      const p = absPath(f, cwd);
      if (seen.has(p)) continue;
      seen.add(p);
      out.push({
        path: p,
        op: 'modify',
        added: 0,
        removed: 0,
        hunks: [],
        source: 'reported',
        statsOnly: true,
      });
    }
    return out;
  }

  if (!filePath) return [];
  const path = absPath(filePath, cwd);

  if (name === 'Write') {
    const reported = toHunks(r.structuredPatch);
    const created = r.type === 'create' || (r.type === undefined && r.originalFile === null);
    if (created)
      return [
        diffTexts(path, 'create', '', str(r.content) ?? str(input.content) ?? '', 'computed'),
      ];
    if (reported.length) return [changeFromHunks(path, 'modify', reported, 'patch')];
    const original = str(r.originalFile);
    const content = str(r.content) ?? str(input.content);
    if (original !== undefined && content !== undefined)
      return [diffTexts(path, 'modify', original, content)];
    if (content !== undefined) {
      // Unknown whether the file existed: show the written content as added.
      return [{ ...diffTexts(path, 'create', '', content), op: 'modify', approx: true }];
    }
    return [];
  }

  if (name === 'Edit' || name === 'MultiEdit') {
    const reported = toHunks(r.structuredPatch);
    if (reported.length) return [changeFromHunks(path, 'modify', reported, 'patch')];
    const specs = editSpecs(name, input);
    const original = str(r.originalFile);
    if (original !== undefined) {
      let text: string | null = original;
      for (const s of specs) text = text === null ? null : applyReplace(text, s.old, s.new, s.all);
      if (text !== null) return [diffTexts(path, 'modify', original, text)];
    }
    return [snippetChange(path, specs)];
  }

  if (name === 'NotebookEdit') {
    return [
      { path, op: 'modify', added: 0, removed: 0, hunks: [], source: 'reported', statsOnly: true },
    ];
  }
  return [];
}

/**
 * Codex apply_patch format:
 *   *** Begin Patch / *** Add File: p / *** Update File: p / *** Move to: q /
 *   *** Delete File: p / @@ [context] / ' '|'+'|'-' lines / *** End of File / *** End Patch
 * Hunks carry no line numbers.
 */
export function parseApplyPatch(patch: string, cwd: string | null): FileChange[] {
  const out: FileChange[] = [];
  let cur: { path: string; op: FileChange['op']; oldPath?: string; hunks: Hunk[] } | null = null;
  let hunk: Hunk | null = null;
  const flush = () => {
    if (!cur) return;
    if (hunk && hunk.lines.length) cur.hunks.push(hunk);
    hunk = null;
    if (cur.op === 'delete') {
      out.push({
        path: cur.path,
        op: 'delete',
        added: 0,
        removed: 0,
        hunks: [],
        source: 'patch',
        statsOnly: true,
      });
    } else {
      const extra: Partial<FileChange> = { noLineNumbers: true };
      if (cur.oldPath) extra.oldPath = cur.oldPath;
      out.push(changeFromHunks(cur.path, cur.op, cur.hunks, 'patch', extra));
    }
    cur = null;
  };
  for (const raw of patch.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    let m: RegExpExecArray | null;
    if ((m = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line))) {
      flush();
      const op = m[1] === 'Add' ? 'create' : m[1] === 'Delete' ? 'delete' : 'modify';
      cur = { path: absPath(m[2]!.trim(), cwd), op, hunks: [] };
      if (op === 'create') hunk = { oldStart: 0, oldLines: 0, newStart: 1, newLines: 0, lines: [] };
    } else if ((m = /^\*\*\* Move to: (.+)$/.exec(line)) && cur) {
      cur.oldPath = cur.path;
      cur.path = absPath(m[1]!.trim(), cwd);
      cur.op = 'rename';
    } else if (line.startsWith('*** ')) {
      // Begin/End Patch, End of File
      if (line.startsWith('*** End Patch')) flush();
    } else if (line.startsWith('@@') && cur) {
      if (hunk && hunk.lines.length) cur.hunks.push(hunk);
      hunk = { oldStart: 0, oldLines: 0, newStart: 0, newLines: 0, lines: [] };
    } else if (cur && /^[ +-]/.test(line)) {
      hunk ??= { oldStart: 0, oldLines: 0, newStart: 0, newLines: 0, lines: [] };
      hunk.lines.push(line);
      if (line[0] !== '+') hunk.oldLines++;
      if (line[0] !== '-') hunk.newLines++;
    }
  }
  flush();
  return out;
}

/** Gemini CLI: edit and write_file results carry a FileDiff with both contents. */
export function geminiChanges(
  name: string,
  args: unknown,
  resultDisplay: unknown,
  cwd: string | null,
): FileChange[] {
  if (!isRecord(resultDisplay) || typeof resultDisplay.fileDiff !== 'string') return [];
  const a = isRecord(args) ? args : {};
  const p = str(resultDisplay.filePath) ?? str(a.file_path) ?? str(resultDisplay.fileName);
  if (!p) return [];
  const path = absPath(p, cwd);
  const original = resultDisplay.originalContent;
  const created = resultDisplay.isNewFile === true || original === null || original === undefined;
  const newContent = str(resultDisplay.newContent);
  if (newContent !== undefined && (created || typeof original === 'string')) {
    return [
      diffTexts(
        path,
        created ? 'create' : 'modify',
        created ? '' : (original as string),
        newContent,
      ),
    ];
  }
  return [
    changeFromHunks(
      path,
      created ? 'create' : 'modify',
      parseUnified(resultDisplay.fileDiff),
      'patch',
    ),
  ];
}
