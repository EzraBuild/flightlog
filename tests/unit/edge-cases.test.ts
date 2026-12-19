import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildTree, filesAt, touchFinder } from '../../src/core/files';
import { tildePath } from '../../src/core/format';
import { TEXT_CAP, type ToolStep } from '../../src/core/model';
import { ClaudeParser } from '../../src/core/parse/claude';
import { redactSession } from '../../src/core/redact/redact';
import { summarize } from '../../src/core/summary';
import { loadSession } from '../../src/node/load';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'flightreel-edge-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
const at = () => new Date(Date.UTC(2026, 11, 1, 9, 0, n)).toISOString();
const user = (content: unknown, cwd = '/home/dev/app', extra: object = {}) => ({
  type: 'user',
  uuid: `u${++n}`,
  sessionId: 's',
  cwd,
  timestamp: at(),
  message: { role: 'user', content },
  ...extra,
});
const call = (id: string, name: string, input: object, cwd = '/home/dev/app') => ({
  type: 'assistant',
  uuid: `u${++n}`,
  sessionId: 's',
  cwd,
  timestamp: at(),
  message: {
    id: `m${n}`,
    model: 'claude-opus-5-5',
    content: [{ type: 'tool_use', id, name, input }],
  },
});
const result = (id: string, content: string, toolUseResult: object = {}, cwd = '/home/dev/app') =>
  user([{ type: 'tool_result', tool_use_id: id, content }], cwd, { toolUseResult });

function parse(records: object[]) {
  const parser = new ClaudeParser({ file: 'x.jsonl' });
  records.forEach((r, i) => parser.push(JSON.stringify(r), i + 1));
  return parser.finish();
}

describe('edge cases', () => {
  it('reads a log from a newer version, with fields and records it does not know', () => {
    const s = parse([
      { ...user('Start'), version: '9.0.0', brandNewField: { nested: [1, 2] } },
      { type: 'hologram', uuid: 'h1', sessionId: 's', timestamp: at(), beam: 'blue' },
      { type: 'sidecar-from-the-future', sessionId: 's' },
    ]);
    expect(s.warnings.formatVersion).toBe('9.0.0');
    expect(s.meta.title).toBe('Start');
    expect(s.steps.map((x) => x.kind)).toEqual(['prompt', 'unknown']);
    expect(s.steps[1]).toMatchObject({ recordType: 'hologram' });
    expect(s.warnings.skipped['sidecar-from-the-future']).toBe(1);
  });

  it('keeps a huge command output bounded, and says how long it was', () => {
    const huge = 'x'.repeat(5_000_000);
    const start = performance.now();
    const s = parse([
      user('Go'),
      call('t1', 'Bash', { command: 'cat big.log' }),
      result('t1', huge),
    ]);
    expect(performance.now() - start).toBeLessThan(2_000);
    const out = (s.steps[1] as ToolStep).output!;
    expect(out.text.length).toBe(TEXT_CAP);
    expect(out.fullLength).toBe(5_000_000);
  });

  it('shows line counts only for a binary file', () => {
    const png = '\u0089PNG\r\n\u001a\n\u0000\u0000\u0000\rIHDR';
    const file = '/home/dev/app/logo.png';
    const s = parse([
      user('Add a logo'),
      call('t1', 'Write', { file_path: file, content: png }),
      result('t1', 'File created', { type: 'create', filePath: file, content: png }),
    ]);
    const [change] = (s.steps[1] as ToolStep).changes;
    expect(change).toMatchObject({ path: file, statsOnly: true, hunks: [] });
  });

  it('follows a session into a second repository', () => {
    const s = parse([
      user('Fix the client and the server'),
      call(
        't1',
        'Edit',
        { file_path: '/home/dev/web/a.ts', old_string: 'a', new_string: 'b' },
        '/home/dev/web',
      ),
      result(
        't1',
        'ok',
        {
          filePath: '/home/dev/web/a.ts',
          structuredPatch: [
            { oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'] },
          ],
        },
        '/home/dev/web',
      ),
      call(
        't2',
        'Edit',
        { file_path: '/home/dev/api/b.ts', old_string: 'c', new_string: 'd' },
        '/home/dev/api',
      ),
      result(
        't2',
        'ok',
        {
          filePath: '/home/dev/api/b.ts',
          structuredPatch: [
            { oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-c', '+d'] },
          ],
        },
        '/home/dev/api',
      ),
    ]);
    expect(s.meta.cwds).toEqual(['/home/dev/app', '/home/dev/web', '/home/dev/api']);
    expect(summarize(s, {}).files).toBe(2);
    const touches = s.steps.map(touchFinder({}, s.meta.cwd));
    const tree = buildTree([...filesAt(touches, 99).keys()], s.meta.cwd);
    expect(tree.map((t) => t.name)).toEqual(['/home/dev']);
  });

  it('reads a log recorded on Windows, wherever it is viewed', async () => {
    const cwd = 'C:\\Users\\dev\\shop';
    const file = `${cwd}\\src\\cart.ts`;
    const s = parse([
      user('Fix rounding', cwd),
      call('t1', 'Edit', { file_path: file, old_string: 'a', new_string: 'b' }, cwd),
      result(
        't1',
        'ok',
        {
          filePath: file,
          structuredPatch: [
            { oldStart: 3, oldLines: 1, newStart: 3, newLines: 1, lines: ['-a', '+b'] },
          ],
        },
        cwd,
      ),
    ]);
    const edit = s.steps[1] as ToolStep;
    expect(edit.title).toBe('src/cart.ts');
    expect(edit.changes[0]!.path).toBe('C:/Users/dev/shop/src/cart.ts');
    expect(tildePath(cwd, 'c:\\users\\dev')).toBe('~/shop');
    const touches = s.steps.map(touchFinder({}, cwd));
    const tree = buildTree([...filesAt(touches, 9).keys()], cwd);
    expect(tree.map((t) => [t.name, t.children.map((c) => c.name)])).toEqual([
      ['src', ['cart.ts']],
    ]);
    const redacted = JSON.stringify(redactSession(s).session);
    expect(redacted).not.toMatch(/Users[\\/]+dev/);
  });

  it('reads logs with Windows line endings, and empty ones', async () => {
    const crlf = path.join(tmp, 'crlf.jsonl');
    writeFileSync(
      crlf,
      [user('One'), user('Two')].map((r) => JSON.stringify(r)).join('\r\n') + '\r\n',
    );
    const s = await loadSession({ agent: 'claude-code', file: crlf });
    expect(s.steps).toHaveLength(2);
    expect(s.warnings.corruptLines).toBe(0);
    const empty = path.join(tmp, 'empty.jsonl');
    writeFileSync(empty, '');
    const e = await loadSession({ agent: 'claude-code', file: empty });
    expect(e.steps).toEqual([]);
    expect(e.meta.title).toBe('Untitled session');
  });
});
