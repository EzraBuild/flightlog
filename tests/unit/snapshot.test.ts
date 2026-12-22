import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ClaudeParser } from '../../src/core/parse/claude';
import { CodexParser } from '../../src/core/parse/codex';
import type { LineParser } from '../../src/core/parse/common';
import { writeDemoHome } from '../support/demo-home';

const root = mkdtempSync(path.join(os.tmpdir(), 'flightreel-snapshot-'));
writeDemoHome(root);
afterAll(() => rmSync(root, { recursive: true, force: true }));

function logs(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== 'subagents') logs(p, out);
    } else if (name.endsWith('.jsonl') && !p.includes(`${path.sep}gemini`)) out.push(p);
  }
  return out;
}

const files = [...logs('tests/fixtures/claude'), ...logs('tests/fixtures/codex'), ...logs(root)];
const parserFor = (file: string): LineParser =>
  file.includes(`${path.sep}.codex${path.sep}`) || file.includes(`fixtures${path.sep}codex`)
    ? new CodexParser({ file })
    : new ClaudeParser({ file });

describe('reading a log in parts', () => {
  it('has logs of both agents to read', () => {
    expect(files.some((f) => parserFor(f) instanceof CodexParser)).toBe(true);
    expect(files.filter((f) => parserFor(f) instanceof ClaudeParser).length).toBeGreaterThan(4);
  });

  it.each(files.map((f) => [path.relative(process.cwd(), f), f]))(
    'gives after every line what a full read of those lines gives: %s',
    (_name, file) => {
      const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
      const growing = parserFor(file);
      // JSON kept per step, as the live view keeps it: made again only for changed steps.
      const kept = new WeakMap<object, string>();
      for (let n = 1; n <= lines.length; n++) {
        growing.push(lines[n - 1]!, n);
        for (const s of growing.takeTouched()) kept.delete(s);
        const full = parserFor(file);
        lines.slice(0, n).forEach((l, i) => full.push(l, i + 1));
        const snapshot = growing.snapshot();
        expect(snapshot, `after line ${n}`).toEqual(full.finish());
        const json = snapshot.steps.map((s) => {
          if (!kept.has(s)) kept.set(s, JSON.stringify(s));
          return kept.get(s);
        });
        expect(json, `JSON after line ${n}`).toEqual(snapshot.steps.map((s) => JSON.stringify(s)));
      }
      const once = parserFor(file);
      lines.forEach((l, i) => once.push(l, i + 1));
      expect(growing.finish()).toEqual(once.finish());
    },
  );
});

describe('hidden steps', () => {
  it('keep their id while the log grows, so an update sends only what is new', () => {
    const parser = new ClaudeParser({ file: 'x.jsonl' });
    const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
    const line = (n: number, r: object) =>
      parser.push(JSON.stringify({ sessionId: 's', timestamp: at(n), ...r }), n);
    line(1, { type: 'user', uuid: 'u1', message: { role: 'user', content: 'Go' } });
    // A response with tokens but nothing to show.
    line(2, {
      type: 'assistant',
      uuid: 'a1',
      message: {
        id: 'msg_quiet',
        model: 'claude-opus-5-5',
        content: [{ type: 'thinking', thinking: '', signature: 'x' }],
        usage: { input_tokens: 5, output_tokens: 40 },
      },
    });
    const hidden = () => parser.snapshot().steps.filter((s) => s.kind === 'thinking' && s.hidden);
    const first = hidden();
    expect(first).toHaveLength(1);
    for (let n = 3; n < 8; n++) {
      line(n, { type: 'user', uuid: `u${n}`, message: { role: 'user', content: `More ${n}` } });
    }
    expect(hidden().map((s) => s.id)).toEqual(first.map((s) => s.id));
  });
});
