import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ToolStep } from '../../src/core/model';
import { parseGemini } from '../../src/core/parse/gemini';
import { loadSession } from '../../src/node/load';

const chats = path.join(import.meta.dirname, '../fixtures/gemini/9f8e7d6c5b4a/chats');

describe('Gemini parser (legacy JSON)', async () => {
  const s = await loadSession({
    agent: 'gemini',
    file: path.join(chats, 'session-2026-10-01T08-00-gemleg01.json'),
  });
  const tools = s.steps.filter((x): x is ToolStep => x.kind === 'tool');

  it('reads the conversation', () => {
    expect(s.meta.sessionId).toBe('gem-legacy-0001');
    expect(s.meta.title).toBe('Rename the helper to formatPrice');
    expect(s.meta.models).toEqual(['gemini-3-pro']);
    expect(s.steps.map((x) => x.kind)).toEqual([
      'prompt',
      'thinking',
      'message',
      'tool',
      'tool',
      'tool',
      'system',
    ]);
  });

  it('maps tools, results and failures', () => {
    expect(tools.map((t) => [t.category, t.status])).toEqual([
      ['bash', 'ok'],
      ['edit', 'ok'],
      ['bash', 'error'],
    ]);
    expect(tools[0]!.output?.text).toBe('src/a.ts:1:fmt');
    expect(tools[2]!.output?.text).toBe('lint failed');
  });

  it('counts tokens once per response, thoughts as output', () => {
    const u = s.steps.find((x) => x.usage)!.usage!;
    expect(u).toMatchObject({ input: 2000, cacheRead: 3000, output: 200, reasoning: 80 });
  });
});

describe('Gemini parser (JSONL)', async () => {
  const s = await loadSession({
    agent: 'gemini',
    file: path.join(chats, 'session-2026-11-05T12-00-gemjsonl.jsonl'),
  });

  it('applies rewinds, replacements and metadata updates like the CLI', () => {
    expect(s.meta.sessionId).toBe('gem-jsonl-0002');
    expect(s.meta.title).toBe('Dark mode toggle');
    const prompts = s.steps
      .filter((x) => x.kind === 'prompt')
      .map((x) => x.kind === 'prompt' && x.text.text);
    expect(prompts).toEqual(['Add a dark mode toggle']);
    const tool = s.steps.find((x): x is ToolStep => x.kind === 'tool')!;
    expect(tool).toMatchObject({ name: 'write_file', category: 'write', status: 'ok' });
    expect(s.meta.endedAt).toBe(Date.parse('2026-11-05T12:02:00.000Z'));
  });

  it('survives garbage', () => {
    const g = parseGemini(
      '{"sessionId":"x","projectHash":"y"}\nnot json\n{"id":"m1","type":"alien","content":"?"}\n',
      {
        file: 'x.jsonl',
      },
    );
    expect(g.warnings.corruptLines).toBe(1);
    expect(g.steps.map((x) => x.kind)).toEqual(['unknown']);
  });
});
