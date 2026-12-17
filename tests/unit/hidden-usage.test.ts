import { describe, expect, it } from 'vitest';
import type { Session } from '../../src/core/model';
import { ClaudeParser } from '../../src/core/parse/claude';
import { CodexParser } from '../../src/core/parse/codex';
import { parseGemini } from '../../src/core/parse/gemini';

const outline = (s: Session) =>
  s.steps.map((x) => [x.kind === 'thinking' && x.hidden ? 'hidden' : x.kind, x.usage?.output ?? 0]);

describe('usage of responses with nothing visible', () => {
  const claude = (...rows: [type: string, msg: string, block: object | string, out?: number][]) => {
    const p = new ClaudeParser({ file: 'x.jsonl' });
    rows.forEach(([type, id, block, out], i) => {
      const message =
        type === 'user'
          ? { role: 'user', content: block }
          : { id, model: 'claude-opus-5-5', content: [block], usage: { output_tokens: out } };
      const timestamp = new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString();
      p.push(JSON.stringify({ type, uuid: `u${i}`, timestamp, message }), i + 1);
    });
    return p.finish();
  };
  const hidden = { type: 'thinking', thinking: '', signature: 'x' };
  const text = (t: string) => ({ type: 'text', text: t });

  it('keeps a Claude Code thinking-only response where it happened', () => {
    const s = claude(
      ['user', '', 'one'],
      ['assistant', 'm1', hidden, 128_000],
      ['user', '', 'two'],
      ['assistant', 'm2', hidden, 7],
      ['assistant', 'm3', text('done'), 20],
    );
    expect(outline(s)).toEqual([
      ['prompt', 0],
      ['hidden', 128_000],
      ['prompt', 0],
      ['hidden', 7],
      ['message', 20],
    ]);
    expect(s.steps[1]).toMatchObject({
      model: 'claude-opus-5-5',
      ts: Date.UTC(2026, 0, 1, 0, 0, 1),
    });
  });

  it('adds no extra step when the same response becomes visible later', () => {
    const s = claude(['assistant', 'm1', hidden, 5], ['assistant', 'm1', text('hi'), 40]);
    expect(outline(s)).toEqual([['message', 40]]);
  });

  it('keeps Codex tokens when the first response is only encrypted reasoning', () => {
    const p = new CodexParser({ file: 'x.jsonl' });
    const rows = [
      {
        type: 'response_item',
        payload: { type: 'reasoning', summary: [], encrypted_content: 'x' },
      },
      {
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: { total_token_usage: { input_tokens: 10, output_tokens: 90, total_tokens: 100 } },
        },
      },
    ];
    rows.forEach((r, i) =>
      p.push(JSON.stringify({ timestamp: '2026-01-01T00:00:00Z', ...r }), i + 1),
    );
    expect(outline(p.finish())).toEqual([['hidden', 90]]);
  });

  it('keeps Gemini tokens of an empty response', () => {
    const line = (o: object) => JSON.stringify(o) + '\n';
    const s = parseGemini(
      line({ sessionId: 's', projectHash: 'p' }) +
        line({
          id: 'm1',
          type: 'gemini',
          content: '',
          tokens: { input: 5, output: 3, thoughts: 4 },
        }),
      { file: 'x.jsonl' },
    );
    expect(outline(s)).toEqual([['hidden', 7]]);
  });
});
