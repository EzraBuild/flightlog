import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { formatCount } from '../core/format.js';
import { sessionKey } from '../node/api.js';
import { buildExport, type ExportFiles } from '../node/export.js';
import { SessionIndex, type IndexEntry } from '../node/index-store.js';

export const EXPORT_HELP = `Usage: flightreel export <session> [options]

Save one session as a single HTML file that works offline. Secrets, email
addresses, your user name and home folder paths are removed unless you say not to.

<session> is the path of a log file, a session id or the start of one, or
"latest" for the session that changed last.

Options:
  -o, --output <file>   Where to save it (default: a name from the title, here)
  --no-file-contents    Leave out diffs and file contents, keep line counts
  --no-subagents        Leave out the steps of subagents
  --no-redact           Keep everything, secrets included. Never share such a file.
  -h, --help            Print this help`;

/** Find a session by log path, session id (or its start), key, or "latest". */
export function findSession(entries: readonly IndexEntry[], wanted: string): IndexEntry[] {
  if (wanted === 'latest') {
    const newest = [...entries].sort((a, b) => b.file.mtimeMs - a.file.mtimeMs)[0];
    return newest ? [newest] : [];
  }
  const asPath = path.resolve(wanted);
  const byPath = entries.filter((e) => path.resolve(e.file.file) === asPath);
  if (byPath.length) return byPath;
  const id = wanted.toLowerCase();
  const exact = entries.filter(
    (e) => e.meta?.sessionId.toLowerCase() === id || sessionKey(e.file.file) === id,
  );
  if (exact.length) return exact;
  return id.length >= 4
    ? entries.filter((e) => e.meta?.sessionId.toLowerCase().startsWith(id))
    : [];
}

type Write = (line: string) => void;

export async function exportCommand(
  argv: string[],
  files: ExportFiles,
  index: SessionIndex,
  { out = (l: string) => console.log(l), err = (l: string) => console.error(l) } = {},
): Promise<number> {
  let values;
  let positionals;
  try {
    ({ values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        output: { type: 'string', short: 'o' },
        'no-file-contents': { type: 'boolean', default: false },
        'no-subagents': { type: 'boolean', default: false },
        'no-redact': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    }));
  } catch (e) {
    err(`flightreel: ${(e as Error).message}\n\n${EXPORT_HELP}`);
    return 2;
  }
  if (values.help) {
    out(EXPORT_HELP);
    return 0;
  }
  if (positionals.length !== 1) {
    err(`flightreel: name one session to export.\n\n${EXPORT_HELP}`);
    return 2;
  }
  if (!existsSync(files.template)) {
    err('flightreel: this copy of Flightreel was built without the export page.');
    return 1;
  }
  const found = findSession(await index.open(), positionals[0]!);
  if (found.length === 0) {
    err(`flightreel: no session matches "${positionals[0]}". Try "latest" or a log file path.`);
    return 1;
  }
  if (found.length > 1) {
    err(`flightreel: "${positionals[0]}" matches ${found.length} sessions. Give more of the id.`);
    return 1;
  }
  const redact = !values['no-redact'];
  const { html, name, preview } = await buildExport(
    found[0]!.file,
    {
      redact,
      fileContents: !values['no-file-contents'],
      subagents: !values['no-subagents'],
    },
    files,
  );
  const target = path.resolve(values.output ?? name);
  writeFileSync(target, html);
  report(out, target, preview, redact);
  return 0;
}

function report(
  out: Write,
  target: string,
  p: Awaited<ReturnType<typeof buildExport>>['preview'],
  redact: boolean,
) {
  const mb = (p.bytes / 1_000_000).toFixed(1);
  out(`Saved ${target}`);
  out(`${formatCount(p.steps)} steps, ${mb} MB, made in ${(p.ms / 1000).toFixed(1)} s.`);
  if (!redact) {
    out('Nothing was removed. This file can contain secrets: do not share it.');
    return;
  }
  const removed = p.findings.reduce((n, f) => n + f.count, 0);
  if (removed === 0) out('No secrets or personal details found.');
  else {
    out(`Removed ${formatCount(removed)} secrets and personal details:`);
    for (const f of p.findings) out(`  ${String(f.count).padStart(5)}  ${f.label}  ${f.masked}`);
  }
  out(
    'Redaction finds known kinds of secrets, not all of them. Look through the file before you share it.',
  );
}
