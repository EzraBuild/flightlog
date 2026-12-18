import { describe, expect, it } from 'vitest';
import { parseInline, parseMarkdown } from '../../src/core/markdown';

const kinds = (source: string) => parseMarkdown(source).map((b) => b.kind);

describe('Markdown of agent messages', () => {
  it('reads blocks', () => {
    const source = [
      '# Title',
      'Two lines',
      'of text.',
      '- one',
      '  - two',
      '3. three',
      '> quoted',
      '> more',
      '---',
      '| a | b |',
      '|---|:-:|',
      '| 1 | `x\\|y` |',
      '```ts',
      'const a = 1;',
      '```',
    ].join('\n');
    const blocks = parseMarkdown(source);
    expect(blocks.map((b) => b.kind)).toEqual([
      'heading',
      'paragraph',
      'item',
      'item',
      'item',
      'quote',
      'rule',
      'table',
      'code',
    ]);
    expect(blocks[1]).toEqual({
      kind: 'paragraph',
      text: [{ kind: 'text', text: 'Two lines\nof text.' }],
    });
    expect(blocks[3]).toMatchObject({ depth: 1, marker: '' });
    expect(blocks[4]).toMatchObject({ marker: '3.' });
    expect(blocks[7]).toMatchObject({ rows: [[[{ text: '1' }], [{ kind: 'code', text: 'x|y' }]]] });
    expect(blocks[8]).toEqual({ kind: 'code', info: 'ts', lines: ['const a = 1;'] });
  });

  it('keeps code that is never closed, and fences inside longer fences', () => {
    expect(parseMarkdown('```\na\nb')).toEqual([{ kind: 'code', info: '', lines: ['a', 'b'] }]);
    const nested = parseMarkdown('````md\n```js\nx\n```\n````');
    expect(nested).toEqual([{ kind: 'code', info: 'md', lines: ['```js', 'x', '```'] }]);
  });

  it('does not take dashes or pipes in text for lists, rules or tables', () => {
    expect(kinds('a | b')).toEqual(['paragraph']);
    expect(kinds('-not a list')).toEqual(['paragraph']);
    expect(kinds('2026. was good')).toEqual(['item']); // Same as every Markdown reader.
    expect(kinds('')).toEqual([]);
  });

  it('reads inline styles', () => {
    expect(parseInline('a `b` **c** *d* https://x.dev/a.')).toEqual([
      { kind: 'text', text: 'a ' },
      { kind: 'code', text: 'b' },
      { kind: 'text', text: ' ' },
      { kind: 'strong', text: 'c' },
      { kind: 'text', text: ' ' },
      { kind: 'em', text: 'd' },
      { kind: 'text', text: ' ' },
      { kind: 'link', text: 'https://x.dev/a', href: 'https://x.dev/a' },
      { kind: 'text', text: '.' },
    ]);
    // Stars in code-like text are not emphasis.
    expect(parseInline('src/**/*.ts and a * b * c')).toHaveLength(1);
  });

  it('never makes a link that could run code', () => {
    expect(parseInline('[click](javascript:alert(1))').some((p) => p.kind === 'link')).toBe(false);
    expect(parseInline('[file](src/a.ts)')).toEqual([
      { kind: 'text', text: 'file' },
      { kind: 'code', text: 'src/a.ts' },
    ]);
    expect(parseInline('[ok](https://x.dev)')).toEqual([
      { kind: 'link', text: 'ok', href: 'https://x.dev' },
    ]);
  });

  it('loses no text', () => {
    const source = 'Weird **bold `code\n\n* * *x\n|only|\n###no space\n`` a ` b ``';
    const text = JSON.stringify(parseMarkdown(source));
    for (const word of ['Weird', 'bold', 'code', 'only', 'no space', 'a ` b']) {
      expect(text).toContain(word);
    }
  });

  it('stays quick on hostile input', () => {
    const start = performance.now();
    // 64 KB each, the most a message holds.
    parseMarkdown('**a '.repeat(16_000));
    parseMarkdown('`'.repeat(64_000));
    parseMarkdown('[a]('.repeat(16_000));
    parseMarkdown('*a '.repeat(16_000));
    parseMarkdown('['.repeat(64_000));
    parseMarkdown('`a '.repeat(20_000));
    expect(performance.now() - start).toBeLessThan(1_500);
  });
});
