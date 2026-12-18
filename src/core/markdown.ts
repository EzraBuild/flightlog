/**
 * The Markdown that agents write, as data. Covers what appears in their messages:
 * headings, lists, quotes, tables, code and inline styles. Anything else stays
 * text, so nothing an agent wrote is ever hidden. Never produces HTML.
 */

export type Inline =
  | { kind: 'text' | 'code' | 'strong' | 'em'; text: string }
  | { kind: 'link'; text: string; href: string };

export type Block =
  | { kind: 'heading'; level: number; text: Inline[] }
  | { kind: 'paragraph'; text: Inline[] }
  | { kind: 'quote'; text: Inline[] }
  | { kind: 'item'; depth: number; marker: string; text: Inline[] }
  | { kind: 'code'; info: string; lines: string[] }
  | { kind: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { kind: 'rule' };

/**
 * Every span has a length limit and stops at characters that cannot be inside it,
 * so text full of unclosed markers takes linear time, not quadratic.
 */
const INLINE = new RegExp(
  [
    '(?<tick>`+)(?<code>[^`](?:[^]{0,2000}?[^`])?)\\k<tick>(?!`)',
    '\\*\\*(?<strong>\\S(?:[^\\n]{0,500}?\\S)?)\\*\\*',
    '(?<![\\w*])[*](?<em>[^\\s*](?:[^*]*[^\\s*])?)[*](?![\\w*])',
    '\\[(?<label>[^\\]\\n]{1,300})\\]\\((?<href>[^\\s()[\\]]{1,2000})\\)',
    '(?<url>https?://[^\\s<>()]+[^\\s<>().,;:!?\'"])',
  ].join('|'),
  'gs',
);

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const plain = (t: string) => {
    if (t) out.push({ kind: 'text', text: t });
  };
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    const g = m.groups!;
    plain(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (g.code !== undefined) out.push({ kind: 'code', text: g.code });
    else if (g.strong !== undefined) out.push({ kind: 'strong', text: g.strong.replace(/`/g, '') });
    else if (g.em !== undefined) out.push({ kind: 'em', text: g.em });
    else if (g.url !== undefined) out.push({ kind: 'link', text: g.url, href: g.url });
    else if (/^https?:\/\//i.test(g.href!)) {
      out.push({ kind: 'link', text: g.label!, href: g.href! });
    } else out.push({ kind: 'text', text: g.label! }, { kind: 'code', text: g.href! });
  }
  plain(text.slice(at));
  return out;
}

const cells = (line: string): Inline[][] =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((c) => parseInline(c.trim().replaceAll('\\|', '|')));

const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/;
const ITEM = /^(\s*)([-*+]|\d{1,4}[.)])\s+(.*)$/;
const STARTS_BLOCK = /^\s*(?:#{1,6}\s|>|`{3,}|~{3,}|(?:[-*+]|\d{1,4}[.)])\s)/;

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let i = 0;
  /** This line and the ones after it that belong to the same paragraph. */
  const run = (first: string): string => {
    const parts = [first];
    while (i < lines.length && lines[i]!.trim() && !STARTS_BLOCK.test(lines[i]!)) {
      parts.push(lines[i++]!.trim());
    }
    return parts.join('\n');
  };
  while (i < lines.length) {
    const line = lines[i++]!;
    if (!line.trim()) continue;

    const fence = FENCE.exec(line);
    if (fence) {
      const [, indent, marks, info] = fence;
      const code: string[] = [];
      const closes = (l: string) => {
        const t = l.trim();
        return t.length >= marks!.length && t === marks![0]!.repeat(t.length);
      };
      while (i < lines.length && !closes(lines[i]!)) {
        const l = lines[i++]!;
        code.push(l.startsWith(indent!) ? l.slice(indent!.length) : l);
      }
      i++;
      out.push({ kind: 'code', info: info!.trim(), lines: code });
      continue;
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    if (heading) {
      out.push({ kind: 'heading', level: heading[1]!.length, text: parseInline(heading[2]!) });
      continue;
    }
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      out.push({ kind: 'rule' });
      continue;
    }
    if (/^\s{0,3}>/.test(line)) {
      const quoted = [line];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i]!)) quoted.push(lines[i++]!);
      const text = quoted.map((l) => l.replace(/^\s*>\s?/, '')).join('\n');
      out.push({ kind: 'quote', text: parseInline(text) });
      continue;
    }
    if (
      line.includes('|') &&
      /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i] ?? '')
    ) {
      i++;
      const rows: Inline[][][] = [];
      while (i < lines.length && lines[i]!.includes('|')) rows.push(cells(lines[i++]!));
      out.push({ kind: 'table', head: cells(line), rows });
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const [, indent, mark, text] = item;
      const depth = Math.min(4, Math.floor(indent!.replaceAll('\t', '    ').length / 2));
      const marker = /\d/.test(mark!) ? mark! : '';
      out.push({ kind: 'item', depth, marker, text: parseInline(run(text!)) });
      continue;
    }
    out.push({ kind: 'paragraph', text: parseInline(run(line.trim())) });
  }
  return out;
}
