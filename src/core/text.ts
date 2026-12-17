/** Text from logs, made ready to show. */

// Colours and cursor moves that terminals understand and a page does not.
const ANSI =
  // eslint-disable-next-line no-control-regex
  /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g;

/**
 * Lines of a command's output as a terminal would leave them: without colour
 * codes, and with only the last version of a line that was redrawn (progress bars).
 */
export function outputLines(text: string): string[] {
  const plain = text.includes('\u001b') ? text.replace(ANSI, '') : text;
  const lines = plain.replace(/\r+\n/g, '\n').split('\n');
  while (lines.length > 1 && lines.at(-1)!.trim() === '') lines.pop();
  while (lines.length > 1 && lines[0]!.trim() === '') lines.shift();
  return lines.map((l) => {
    const at = l.lastIndexOf('\r');
    return at === -1 ? l : l.slice(at + 1) || l.slice(0, at).split('\r').at(-1)!;
  });
}

/** A case-insensitive pattern for a piece of text, or null when there is nothing to find. */
export function findPattern(query: string, flags = 'i'): RegExp | null {
  const q = query.trim();
  return q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags) : null;
}
