import { memo, useMemo, type CSSProperties } from 'react';
import { languageOfFence } from '../../core/languages';
import { parseMarkdown, type Block, type Inline } from '../../core/markdown';
import { Lines } from '../code/Lines';
import { Mark } from '../code/Mark';

const Text = ({ parts }: { parts: Inline[] }) =>
  parts.map((p, i) => {
    const text = <Mark key={i} text={p.text} />;
    switch (p.kind) {
      case 'text':
        return text;
      case 'code':
        return <code key={i}>{text}</code>;
      case 'strong':
        return <strong key={i}>{text}</strong>;
      case 'em':
        return <em key={i}>{text}</em>;
      case 'link':
        return (
          <a key={i} href={p.href} target="_blank" rel="noreferrer noopener" title={p.href}>
            {text}
          </a>
        );
    }
  });

function BlockView({ block: b }: { block: Block }) {
  switch (b.kind) {
    case 'heading':
      // Not a real heading: it would break the outline of the page.
      return (
        <p className="md-heading" data-level={b.level}>
          <Text parts={b.text} />
        </p>
      );
    case 'paragraph':
      return (
        <p>
          <Text parts={b.text} />
        </p>
      );
    case 'quote':
      return (
        <blockquote>
          <Text parts={b.text} />
        </blockquote>
      );
    case 'item':
      return (
        <p
          className="md-item"
          data-marker={b.marker || '–'}
          style={{ '--depth': b.depth } as CSSProperties}
        >
          <Text parts={b.text} />
        </p>
      );
    case 'code':
      return <Lines lines={b.lines} lang={languageOfFence(b.info)} />;
    case 'rule':
      return <hr />;
    case 'table':
      return (
        <div className="md-table">
          <table>
            <thead>
              <tr>
                {b.head.map((c, i) => (
                  <th key={i} scope="col">
                    <Text parts={c} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j}>
                      <Text parts={c} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

/** An agent's message. Built from data, so log text can never become HTML. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return (
    <div className="prose">
      {blocks.map((b, i) => (
        <BlockView key={i} block={b} />
      ))}
    </div>
  );
});
