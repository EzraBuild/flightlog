import { useContext, type ReactNode } from 'react';
import type { FileChange } from '../../core/model';
import { findPattern } from '../../core/text';
import { languageOfFile } from '../../core/languages';
import { Mark, QueryContext } from './Mark';
import { useHighlight } from './highlight';
import type { Token } from './shiki';

const inColour = (tokens: Token[]): ReactNode =>
  tokens.map((t, i) =>
    t.color ? (
      <span key={i} style={{ color: t.color }}>
        {t.text}
      </span>
    ) : (
      t.text
    ),
  );

/** One line of code. A line with a search match shows the match instead of colours. */
function LineText({ text, tokens }: { text: string; tokens: Token[] | undefined }): ReactNode {
  const pattern = findPattern(useContext(QueryContext));
  if (!tokens || pattern?.test(text)) return <Mark text={text} />;
  return inColour(tokens);
}

/** Output or code as plain lines. `wrap` breaks long lines, for prose such as a reason. */
export function Lines({
  lines,
  lang = null,
  wrap = false,
}: {
  lines: string[];
  lang?: string | null;
  wrap?: boolean;
}) {
  const tokens = useHighlight(lang ? lines.join('\n') : '', lang);
  return (
    <div className={wrap ? 'code wrap' : 'code'}>
      <pre>
        {lines.map((l, i) => (
          <span key={i} className="line">
            <LineText text={l} tokens={tokens?.[i]} />
            {'\n'}
          </span>
        ))}
      </pre>
    </div>
  );
}

export interface DiffLine {
  kind: 'add' | 'del' | 'same' | 'hunk';
  text: string;
  oldNo?: number;
  newNo?: number;
}

/** A change as one flat list of lines, so a preview can cut it anywhere. */
export function diffLines(change: FileChange): DiffLine[] {
  const out: DiffLine[] = [];
  for (const [i, h] of change.hunks.entries()) {
    let oldNo = h.oldStart;
    let newNo = h.newStart;
    if (i > 0) out.push({ kind: 'hunk', text: '' });
    for (const l of h.lines) {
      const text = l.slice(1);
      const line: DiffLine =
        l[0] === '+'
          ? { kind: 'add', text, newNo: newNo++ }
          : l[0] === '-'
            ? { kind: 'del', text, oldNo: oldNo++ }
            : { kind: 'same', text, oldNo: oldNo++, newNo: newNo++ };
      if (change.noLineNumbers) {
        delete line.oldNo;
        delete line.newNo;
      }
      out.push(line);
    }
  }
  return out;
}

const SIGN = { add: '+', del: '−', same: ' ', hunk: '' } as const;
const SPOKEN = { add: 'Added: ', del: 'Removed: ' } as const;

/**
 * Diff lines with colours. Old and new lines are coloured apart, because together
 * they are not valid code (a string can open in a removed line and never close).
 */
export function Diff({ path, lines }: { path: string; lines: DiffLine[] }) {
  const lang = languageOfFile(path);
  const side = (skip: 'add' | 'del') =>
    lines.filter((l) => l.kind !== skip).map((l) => (l.kind === 'hunk' ? '' : l.text));
  const hasOld = lines.some((l) => l.kind === 'del');
  const newTokens = useHighlight(lang ? side('del').join('\n') : '', lang);
  const oldTokens = useHighlight(lang && hasOld ? side('add').join('\n') : '', lang);
  const numbered = lines.some((l) => l.newNo !== undefined || l.oldNo !== undefined);
  let o = 0;
  let n = 0;
  return (
    <div className="code diff" data-numbered={numbered || undefined}>
      <pre>
        {lines.map((l, i) => {
          const tokens = l.kind === 'del' ? oldTokens?.[o] : newTokens?.[n];
          if (l.kind !== 'add') o++;
          if (l.kind !== 'del') n++;
          return (
            <span key={i} className="line" data-kind={l.kind}>
              {numbered && (
                <>
                  <span className="no old" data-no={l.oldNo} />
                  <span className="no" data-no={l.newNo} />
                </>
              )}
              <span className="sign" data-sign={SIGN[l.kind]}>
                {(l.kind === 'add' || l.kind === 'del') && (
                  <span className="sr-only">{SPOKEN[l.kind]}</span>
                )}
              </span>
              <span className="text">
                <LineText text={l.text} tokens={tokens} />
              </span>
              {'\n'}
            </span>
          );
        })}
      </pre>
    </div>
  );
}
