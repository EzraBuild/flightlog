import { createContext, useContext, type ReactNode } from 'react';
import { findPattern } from '../../core/text';

/** What the user is searching for. Everything that shows log text marks it. */
export const QueryContext = createContext('');

/** Text with every match of the search marked. */
export function Mark({ text }: { text: string }): ReactNode {
  const query = useContext(QueryContext);
  const pattern = findPattern(query, 'gi');
  if (!pattern || text.search(pattern) === -1) return text;
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(<mark key={m.index}>{m[0]}</mark>);
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}
