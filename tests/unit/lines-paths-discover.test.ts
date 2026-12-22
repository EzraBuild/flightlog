import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { basename, normalizePath, relativeTo, resolveAgainst } from '../../src/core/paths';
import { agentRoots, discoverSessions } from '../../src/node/discover';
import { readLines } from '../../src/node/lines';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'flightreel-test-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('readLines', () => {
  it('handles CRLF, empty lines, a missing final newline and multibyte text', async () => {
    const f = path.join(tmp, 'a.jsonl');
    writeFileSync(f, '{"a":1}\r\n\n{"b":"héllo ✈"}\n{"c":3}');
    const got: [string, number][] = [];
    const r = await readLines(f, { push: (l, n) => got.push([l, n]) });
    expect(got).toEqual([
      ['{"a":1}', 1],
      ['{"b":"héllo ✈"}', 3],
      ['{"c":3}', 4],
    ]);
    // The unterminated last line is not counted as consumed.
    expect(r.bytes).toBe(Buffer.byteLength('{"a":1}\r\n\n{"b":"héllo ✈"}\n'));
  });

  it('reads lines larger than the read buffer', async () => {
    const f = path.join(tmp, 'big.jsonl');
    const big = 'x'.repeat(3 * 1024 * 1024);
    writeFileSync(f, `{"big":"${big}"}\n{"small":1}\n`);
    const lens: number[] = [];
    const r = await readLines(f, { push: (l) => lens.push(l.length) });
    expect(lens).toEqual([big.length + 10, 11]);
    // Every byte counts, also of lines that span several reads.
    expect(r.bytes).toBe(statSync(f).size);
  });

  it('skips lines by prefix without decoding them', async () => {
    const f = path.join(tmp, 'skip.jsonl');
    writeFileSync(f, '{"type":"api-request-blob","x":1}\n{"type":"user"}\n');
    const got: string[] = [];
    await readLines(f, {
      skipByPrefix: (p) => p.includes('api-request'),
      push: (l) => got.push(l),
    });
    expect(got).toEqual(['{"type":"user"}']);
  });

  it('splits on newlines only, not on U+2028 or U+2029 inside JSON strings', async () => {
    const f = path.join(tmp, 'u2028.jsonl');
    writeFileSync(f, '{"a":"x\u2028y\u2029z"}\n{"b":1}\n');
    const got: string[] = [];
    await readLines(f, { push: (l) => got.push(l) });
    expect(got.map((l) => JSON.parse(l))).toEqual([{ a: 'x\u2028y\u2029z' }, { b: 1 }]);
  });

  it('can resume from a byte offset', async () => {
    const f = path.join(tmp, 'resume.jsonl');
    writeFileSync(f, '{"n":1}\n{"n":2}\n');
    const got: string[] = [];
    await readLines(f, { push: (l) => got.push(l) }, 8);
    expect(got).toEqual(['{"n":2}']);
  });

  it('reads on from an earlier read, leaving out a line still being written', async () => {
    const f = path.join(tmp, 'growing.jsonl');
    writeFileSync(f, '{"n":1}\n{"n":2}\n{"n":');
    const got: [string, number][] = [];
    const sink = { push: (l: string, n: number) => got.push([l, n]) };
    const first = await readLines(f, sink, 0, Infinity, { completeOnly: true });
    expect(first).toEqual({ bytes: 16, lines: 2 });
    writeFileSync(f, '{"n":1}\n{"n":2}\n{"n":3}\n');
    const next = await readLines(f, sink, first.bytes, Infinity, {
      completeOnly: true,
      firstLine: first.lines + 1,
    });
    expect(next).toEqual({ bytes: 24, lines: 3 });
    expect(got).toEqual([
      ['{"n":1}', 1],
      ['{"n":2}', 2],
      ['{"n":3}', 3],
    ]);
  });
});

describe('paths', () => {
  it('normalizes Windows and POSIX paths the same way on every OS', () => {
    expect(normalizePath('c:\\Users\\dev\\x\\')).toBe('C:/Users/dev/x');
    expect(relativeTo('C:\\Users\\dev\\shop\\src\\a.ts', 'c:\\users\\dev\\shop')).toBe('src/a.ts');
    expect(relativeTo('/home/dev/shop/src/a.ts', '/home/dev/shop')).toBe('src/a.ts');
    expect(relativeTo('/home/dev/other/a.ts', '/home/dev/shop')).toBe('/home/dev/other/a.ts');
    expect(relativeTo('/home/dev/shopping/a.ts', '/home/dev/shop')).toBe('/home/dev/shopping/a.ts');
    expect(resolveAgainst('src/../lib/a.ts', 'C:\\repo')).toBe('C:/repo/lib/a.ts');
    expect(basename('C:\\a\\b.ts')).toBe('b.ts');
  });
});

describe('discoverSessions', () => {
  it('finds sessions of every agent and honors the env overrides', async () => {
    const fixtures = path.join(import.meta.dirname, '../fixtures');
    const home = path.join(tmp, 'home');
    mkdirSync(path.join(home, '.gemini'), { recursive: true });
    const roots = agentRoots(
      {
        CLAUDE_CONFIG_DIR: path.join(tmp, 'cc'),
        CODEX_HOME: path.join(tmp, 'codex'),
        GEMINI_CLI_HOME: home,
      },
      '/nonexistent',
    );
    expect(roots.claude).toBe(path.join(tmp, 'cc', 'projects'));
    expect(roots.codex).toBe(path.join(tmp, 'codex', 'sessions'));
    expect(roots.gemini).toBe(path.join(home, '.gemini', 'tmp'));

    const found = await discoverSessions({
      claude: path.join(fixtures, 'claude'),
      codex: path.join(fixtures, 'codex'),
      gemini: path.join(fixtures, 'gemini'),
    });
    const byAgent = (a: string) =>
      found
        .filter((f) => f.agent === a)
        .map((f) => f.idHint)
        .sort();
    // Subagent transcripts are not listed as sessions of their own.
    expect(byAgent('claude-code')).toEqual([
      '11111111-2222-3333-4444-555555555555',
      '22222222-3333-4444-5555-666666666666',
    ]);
    expect(byAgent('codex')).toEqual([
      '0196aaaa-bbbb-7ccc-8ddd-eeeeffff0000',
      '019a0000-1111-7222-8333-944455556666',
    ]);
    expect(byAgent('gemini')).toEqual([
      'session-2026-10-01T08-00-gemleg01',
      'session-2026-11-05T12-00-gemjsonl',
    ]);
  });

  it('returns nothing (not an error) when the folders do not exist', async () => {
    const found = await discoverSessions({
      claude: '/nope/a',
      codex: '/nope/b',
      gemini: '/nope/c',
    });
    expect(found).toEqual([]);
  });
});
