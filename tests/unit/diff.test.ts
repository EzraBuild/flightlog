import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeChanges, geminiChanges, parseApplyPatch } from '../../src/core/diff/extract';
import { diffTexts, MAX_DIFF_CHARS, MAX_HUNK_LINES } from '../../src/core/diff/hunks';
import type { FileChange, Session, ToolStep } from '../../src/core/model';
import { ClaudeParser } from '../../src/core/parse/claude';
import { loadSession } from '../../src/node/load';

const fx = (...p: string[]) => path.join(import.meta.dirname, '../fixtures', ...p);
const toolChanges = (s: Session) =>
  s.steps.filter((x): x is ToolStep => x.kind === 'tool' && x.changes.length > 0);
const brief = (c: FileChange) => [c.path, c.op, c.added, c.removed];

describe('diffTexts', () => {
  it('produces exact hunks with line numbers', () => {
    const c = diffTexts('/a.ts', 'modify', 'a\nb\nc\nd\n', 'a\nB\nc\nd\ne\n');
    expect([c.added, c.removed]).toEqual([2, 1]);
    expect(c.hunks[0]).toMatchObject({ oldStart: 1, newStart: 1 });
    expect(c.hunks[0]!.lines).toEqual([' a', '-b', '+B', ' c', ' d', '+e']);
  });

  it('treats CRLF and LF the same and drops \\r from lines', () => {
    const c = diffTexts('/a.ts', 'modify', 'one\r\ntwo\r\n', 'one\r\nTWO\r\n');
    expect([c.added, c.removed]).toEqual([1, 1]);
    expect(c.hunks.flatMap((h) => h.lines).some((l) => l.includes('\r'))).toBe(false);
  });

  it('counts a new file without running the diff algorithm', () => {
    const c = diffTexts('/n.ts', 'create', '', 'x\ny\n');
    expect(c).toMatchObject({ op: 'create', added: 2, removed: 0 });
    expect(c.hunks[0]!.lines).toEqual(['+x', '+y']);
  });

  it('gives stats only for binary content', () => {
    expect(diffTexts('/i.png', 'modify', 'PNG\u0000abc', 'PNG\u0000abd')).toMatchObject({
      statsOnly: true,
      hunks: [],
    });
  });

  it('gives approximate stats for huge files instead of hanging', () => {
    const big = 'line\n'.repeat(MAX_DIFF_CHARS / 5 + 10);
    const c = diffTexts('/big.txt', 'modify', big, big + 'more\n');
    expect(c).toMatchObject({ statsOnly: true, approx: true });
  });

  it('caps stored hunk lines but keeps exact counts', () => {
    const text = Array.from({ length: MAX_HUNK_LINES + 500 }, (_, i) => `l${i}`).join('\n');
    const c = diffTexts('/gen.ts', 'create', '', text);
    expect(c.added).toBe(MAX_HUNK_LINES + 500);
    expect(c.truncated).toBe(true);
    expect(c.hunks.reduce((n, h) => n + h.lines.length, 0)).toBe(MAX_HUNK_LINES);
  });
});

describe('Claude Code changes', () => {
  const cwd = '/home/dev/app';

  it('uses the recorded structuredPatch for Edit and the content for Write (fixture)', async () => {
    const s = await loadSession({
      agent: 'claude-code',
      file: fx('claude/-home-dev-acme-api/11111111-2222-3333-4444-555555555555.jsonl'),
    });
    const changes = toolChanges(s).flatMap((t) => t.changes);
    expect(changes.map(brief)).toEqual([
      ['/home/dev/acme-api/src/auth/login.ts', 'modify', 5, 1],
      ['/home/dev/acme-api/src/auth/limit.ts', 'create', 3, 0],
    ]);
    expect(changes[0]!.source).toBe('patch');
    expect(changes[0]!.hunks[0]).toMatchObject({ oldStart: 1, newStart: 1 });
  });

  it('computes Edit diffs from the original file when no patch was recorded', () => {
    const [c] = claudeChanges(
      'Edit',
      { file_path: `${cwd}/x.ts`, old_string: 'b', new_string: 'B' },
      { filePath: `${cwd}/x.ts`, originalFile: 'a\nb\nc\n' },
      cwd,
    );
    expect(c).toMatchObject({ op: 'modify', added: 1, removed: 1, source: 'computed' });
    expect(c!.hunks[0]!.oldStart).toBe(1);
    expect(c!.noLineNumbers).toBeUndefined();
  });

  it('applies replace_all and MultiEdit in order', () => {
    const [all] = claudeChanges(
      'Edit',
      { file_path: 'x.ts', old_string: 'foo', new_string: 'bar', replace_all: true },
      { originalFile: 'foo\nx\nfoo\n' },
      cwd,
    );
    expect([all!.path, all!.added, all!.removed]).toEqual(['/home/dev/app/x.ts', 2, 2]);
    const [multi] = claudeChanges(
      'MultiEdit',
      {
        file_path: `${cwd}/m.ts`,
        edits: [
          { old_string: 'a', new_string: 'b' },
          { old_string: 'b\nc', new_string: 'C' },
        ],
      },
      { originalFile: 'a\nc\nz\n' },
      cwd,
    );
    expect([multi!.added, multi!.removed]).toEqual([1, 2]);
  });

  it('falls back to a snippet diff without line numbers', () => {
    const [c] = claudeChanges(
      'Edit',
      { file_path: `${cwd}/s.ts`, old_str: 'x = 1', new_str: 'x = 2' },
      undefined,
      cwd,
    );
    expect(c).toMatchObject({ added: 1, removed: 1, noLineNumbers: true });
    expect(c!.hunks[0]!.oldStart).toBe(0);
  });

  it('handles Write overwrites with and without a recorded patch', () => {
    const [p] = claudeChanges(
      'Write',
      { file_path: `${cwd}/w.ts`, content: 'new\n' },
      {
        type: 'update',
        filePath: `${cwd}/w.ts`,
        structuredPatch: [
          { oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-old', '+new'] },
        ],
      },
      cwd,
    );
    expect(brief(p!)).toEqual([`${cwd}/w.ts`, 'modify', 1, 1]);
    const [q] = claudeChanges(
      'Write',
      { file_path: `${cwd}/w.ts`, content: 'a\nb\n' },
      { type: 'update', originalFile: 'a\n', content: 'a\nb\n' },
      cwd,
    );
    expect([q!.added, q!.removed]).toEqual([1, 0]);
  });

  it('reads diffs Claude Code recorded for shell commands', () => {
    const changes = claudeChanges(
      'Bash',
      { command: 'sed -i s/a/b/ f.txt' },
      {
        stdout: '',
        bashEditDiff: {
          files: [
            {
              filePath: `${cwd}/f.txt`,
              hunks: [{ oldStart: 3, oldLines: 1, newStart: 3, newLines: 1, lines: ['-a', '+b'] }],
            },
          ],
          moreFiles: 1,
          changedFiles: [`${cwd}/f.txt`, `${cwd}/g.bin`],
        },
      },
      cwd,
    );
    expect(changes.map(brief)).toEqual([
      [`${cwd}/f.txt`, 'modify', 1, 1],
      [`${cwd}/g.bin`, 'modify', 0, 0],
    ]);
    expect(changes[1]!.statsOnly).toBe(true);
  });

  it('records no change for a failed edit', () => {
    const p = new ClaudeParser({ file: 'x.jsonl' });
    const base = { uuid: 'u', sessionId: 's', cwd, timestamp: '2026-01-01T00:00:00Z' };
    p.push(
      JSON.stringify({
        ...base,
        type: 'assistant',
        message: {
          id: 'm',
          model: 'claude-opus-5-5',
          content: [
            {
              type: 'tool_use',
              id: 't1',
              name: 'Edit',
              input: { file_path: `${cwd}/a`, old_string: 'q', new_string: 'r' },
            },
          ],
        },
      }),
      1,
    );
    p.push(
      JSON.stringify({
        ...base,
        uuid: 'u2',
        type: 'user',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 't1',
              is_error: true,
              content: 'String to replace not found',
            },
          ],
        },
        toolUseResult: 'Error: String to replace not found',
      }),
      2,
    );
    const tool = p.finish().steps[0] as ToolStep;
    expect(tool.status).toBe('error');
    expect(tool.changes).toEqual([]);
  });
});

describe('Codex apply_patch', () => {
  it('parses add, update, delete and move', () => {
    const patch = [
      '*** Begin Patch',
      '*** Add File: docs/new.md',
      '+# Title',
      '+body',
      '*** Update File: src/a.ts',
      '@@ function a()',
      ' keep',
      '-old',
      '+new',
      '+extra',
      '@@',
      '-gone',
      '*** Delete File: tmp.txt',
      '*** Update File: src/old.ts',
      '*** Move to: src/renamed.ts',
      '@@',
      '-x',
      '+y',
      '*** End of File',
      '*** End Patch',
    ].join('\r\n');
    const changes = parseApplyPatch(patch, 'C:\\repo');
    expect(changes.map(brief)).toEqual([
      ['C:/repo/docs/new.md', 'create', 2, 0],
      ['C:/repo/src/a.ts', 'modify', 2, 2],
      ['C:/repo/tmp.txt', 'delete', 0, 0],
      ['C:/repo/src/renamed.ts', 'rename', 1, 1],
    ]);
    expect(changes[1]!.hunks).toHaveLength(2);
    expect(changes[1]!.noLineNumbers).toBe(true);
    expect(changes[3]!.oldPath).toBe('C:/repo/src/old.ts');
  });

  it('attaches patches to successful apply_patch calls (fixtures)', async () => {
    const cur = await loadSession({
      agent: 'codex',
      file: fx(
        'codex/2026/11/03/rollout-2026-11-03T14-00-00-019a0000-1111-7222-8333-944455556666.jsonl',
      ),
    });
    expect(
      toolChanges(cur)
        .flatMap((t) => t.changes)
        .map(brief),
    ).toEqual([['C:/Users/dev/projects/shop/src/cart.ts', 'modify', 1, 1]]);
    const legacy = await loadSession({
      agent: 'codex',
      file: fx(
        'codex/2025/05/01/rollout-2025-05-01T10-00-00-0196aaaa-bbbb-7ccc-8ddd-eeeeffff0000.jsonl',
      ),
    });
    expect(
      toolChanges(legacy)
        .flatMap((t) => t.changes)
        .map((c) => [c.op, c.added]),
    ).toEqual([['create', 1]]);
  });
});

describe('Gemini CLI changes', () => {
  it('diffs original and new content with line numbers (fixtures)', async () => {
    const chats = fx('gemini/9f8e7d6c5b4a/chats');
    const leg = await loadSession({
      agent: 'gemini',
      file: path.join(chats, 'session-2026-10-01T08-00-gemleg01.json'),
    });
    expect(
      toolChanges(leg)
        .flatMap((t) => t.changes)
        .map(brief),
    ).toEqual([['/home/dev/store/src/a.ts', 'modify', 1, 1]]);
    const jl = await loadSession({
      agent: 'gemini',
      file: path.join(chats, 'session-2026-11-05T12-00-gemjsonl.jsonl'),
    });
    expect(
      toolChanges(jl)
        .flatMap((t) => t.changes)
        .map(brief),
    ).toEqual([['/home/dev/store/src/theme.ts', 'create', 1, 0]]);
  });

  it('falls back to the unified diff text', () => {
    const [c] = geminiChanges(
      'replace',
      { file_path: '/r/a.ts' },
      {
        fileDiff: '--- a.ts\n+++ a.ts\n@@ -2,1 +2,2 @@\n-x\n+y\n+z\n',
        fileName: 'a.ts',
        originalContent: 'q',
        newContent: undefined,
      },
      '/r',
    );
    expect(brief(c!)).toEqual(['/r/a.ts', 'modify', 2, 1]);
    expect(c!.hunks[0]!.oldStart).toBe(2);
  });
});
