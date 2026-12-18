import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { exportCommand, findSession } from '../../src/cli/export-command';
import {
  exportName,
  fillTemplate,
  languagesOf,
  withoutFileContents,
  type ExportData,
} from '../../src/core/export';
import type { Session, Step, ToolStep } from '../../src/core/model';
import { emptyWarnings } from '../../src/core/model';
import { sessionKey } from '../../src/node/api';
import { buildExport, envSecrets, type ExportFiles } from '../../src/node/export';
import { SessionIndex, type IndexEntry } from '../../src/node/index-store';
import { an, IN_CONTEXT, privateKey, TOKENS, word } from '../support/fake-secrets';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'flightreel-export-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const TEMPLATE =
  '<!doctype html><html><head><title>Flightreel</title></head><body><script id="flightreel-data" type="application/json"></script></body></html>';
writeFileSync(path.join(tmp, 'template.html'), TEMPLATE);
mkdirSync(path.join(tmp, 'grammars'));
writeFileSync(path.join(tmp, 'grammars', 'shellscript.json'), '[{"name":"shellscript"}]');
const files: ExportFiles = {
  template: path.join(tmp, 'template.html'),
  grammars: path.join(tmp, 'grammars'),
};

/** The data inside an exported page. */
const dataOf = (html: string): ExportData =>
  JSON.parse(
    /<script id="flightreel-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html)![1]!,
  ) as ExportData;

const session = (steps: Step[], title = 'Fix <the> "bug" & ship'): Session => ({
  meta: {
    id: 'claude-code:s',
    agent: 'claude-code',
    sessionId: 's',
    file: '/x.jsonl',
    cwd: '/app',
    cwds: ['/app'],
    gitBranch: null,
    title,
    titleSource: 'prompt',
    startedAt: Date.UTC(2026, 11, 17, 9),
    endedAt: null,
    models: [],
    agentVersion: null,
    prLinks: [],
  },
  steps,
  warnings: emptyWarnings(),
});
const data = (s: Session): ExportData => ({
  version: '0',
  exportedAt: 0,
  detail: { key: 'k', session: s, agents: {}, home: '~' },
  grammars: {},
  redacted: true,
  removed: 0,
  fileContents: true,
  subagentsLeftOut: 0,
});
const tool = (part: Partial<ToolStep>): ToolStep => ({
  kind: 'tool',
  id: 't',
  ts: null,
  toolId: 't',
  name: 'Edit',
  category: 'edit',
  title: 'a.ts',
  input: { text: '{"old_string":"a","new_string":"b"}' },
  output: { text: 'secret file text' },
  status: 'ok',
  changes: [
    {
      path: '/app/a.py',
      op: 'modify',
      added: 1,
      removed: 1,
      hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'] }],
      source: 'patch',
    },
  ],
  ...part,
});

describe('the exported page', () => {
  it('can hold any text without it becoming HTML', () => {
    const hostile = '</script><script>alert(1)</script><!-- \u2028';
    const s = session([{ kind: 'prompt', id: 'p', ts: null, text: { text: hostile }, images: 0 }]);
    const html = fillTemplate(TEMPLATE, data(s));
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).toContain(
      '<title>Fix &lt;the&gt; &quot;bug&quot; &amp; ship - Flightreel</title>',
    );
    const back = dataOf(html).detail.session.steps[0];
    expect(back).toMatchObject({ text: { text: hostile } });
    expect(() => fillTemplate('<html></html>', data(s))).toThrow(/place for data/);
  });

  it('leaves out file contents but keeps line counts, also in subagents', () => {
    const inner = tool({ id: 'inner' });
    const host = tool({
      id: 'host',
      output: { text: 'Done' },
      category: 'agent',
      changes: [],
      subagent: { agentId: 'a', label: '', link: 'result', steps: [inner] },
    });
    const run = tool({
      id: 'run',
      category: 'bash',
      output: { text: 'tests passed' },
      changes: [],
    });
    const out = withoutFileContents(session([tool({}), host, run]));
    const [edit, sub, bash] = out.steps as ToolStep[];
    expect(edit!.changes[0]).toMatchObject({ added: 1, removed: 1, hunks: [], hidden: true });
    expect(edit!.input.text).toBe('');
    expect(edit!.output).toBeUndefined();
    expect((sub!.subagent!.steps[0] as ToolStep).changes[0]!.hunks).toEqual([]);
    expect(bash!.output!.text).toBe('tests passed');
    expect(JSON.stringify(out)).not.toContain('secret file text');
  });

  it('takes only the grammars the session needs', () => {
    const message: Step = {
      kind: 'message',
      id: 'm',
      ts: null,
      text: { text: 'Like this:\n```rust\nfn main() {}\n```' },
    };
    const run = tool({ category: 'bash', changes: [], input: { text: 'ls' } });
    expect([...languagesOf([tool({}), message, run])].sort()).toEqual([
      'json',
      'python',
      'rust',
      'shellscript',
    ]);
  });

  it('names the file after the title and the day', () => {
    expect(exportName(session([]))).toBe('fix-the-bug-ship-2026-12-17.flightreel.html');
    expect(exportName(session([], '!!!'))).toBe('session-2026-12-17.flightreel.html');
  });
});

describe('.env values', () => {
  it('are read from the project folders, quoted or not', async () => {
    const dir = path.join(tmp, 'project');
    mkdirSync(dir);
    writeFileSync(
      path.join(dir, '.env'),
      `# comment\nDB_URL="postgres://u:${word}@db/app"\nexport API_KEY=${an(24)}\nSHORT=abc\nEMPTY=\n`,
    );
    writeFileSync(path.join(dir, '.env.local'), `TOKEN='${an(30)}'\r\n`);
    writeFileSync(path.join(dir, 'not-env'), `X=${an(40)}`);
    mkdirSync(path.join(dir, '.env.d'));
    const values = await envSecrets([dir, path.join(tmp, 'missing'), dir]);
    expect(values.sort()).toEqual([an(24), an(30), `postgres://u:${word}@db/app`].sort());
  });
});

const cwd = path.join(tmp, 'shop');
const envValue = `prod-${an(26)}`;
const secrets = [
  ...Object.values(TOKENS),
  ...IN_CONTEXT.map(([, , s]) => s).filter((s) => s.length >= 8),
  ...privateKey().slice(1, -1),
  envValue,
];

/** A Claude Code log that leaks every fake secret in a command, its output and an edit. */
function writeLog(): IndexEntry['file'] {
  mkdirSync(cwd, { recursive: true });
  writeFileSync(path.join(cwd, '.env'), `PAYMENTS_TOKEN=${envValue}\n`);
  const lines = [
    ...Object.values(TOKENS).map((t) => `key = ${t}`),
    ...IN_CONTEXT.map(([, text]) => text),
    // A key is always written whole; its lines alone look like any other base64.
    privateKey().join('\n'),
    `the deploy used ${envValue} again`,
    `mail ops@example.com about it`,
  ];
  let n = 0;
  const base = () => ({
    uuid: `u${++n}`,
    sessionId: 'fake-secrets',
    cwd,
    timestamp: new Date(Date.UTC(2026, 11, 17, 9, 0, n)).toISOString(),
  });
  const records: object[] = [
    { ...base(), type: 'user', message: { role: 'user', content: lines.join('\n') } },
  ];
  lines.forEach((line, i) => {
    const id = `toolu_${i}`;
    records.push({
      ...base(),
      type: 'assistant',
      message: {
        id: `msg_${i}`,
        model: 'claude-opus-5-5',
        content: [{ type: 'tool_use', id, name: 'Bash', input: { command: `echo '${line}'` } }],
      },
    });
    records.push({
      ...base(),
      type: 'user',
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: id, content: line }],
      },
      toolUseResult: {},
    });
  });
  const file = path.join(tmp, 'fake-secrets.jsonl');
  writeFileSync(file, records.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const size = readFileSync(file).length;
  return {
    agent: 'claude-code',
    file,
    idHint: 'fake-secrets',
    size,
    mtimeMs: 0,
  } as IndexEntry['file'];
}

describe('export of the fake-secret set', () => {
  it('contains none of the secrets, in any form', async () => {
    const file = writeLog();
    const { html, preview } = await buildExport(file, {}, files);
    for (const s of secrets) {
      for (const form of [
        s,
        JSON.stringify(s).slice(1, -1),
        JSON.stringify(s).slice(1, -1).replace(/</g, '\\u003c'),
      ]) {
        const at = html.indexOf(form);
        expect(at, `${s.slice(0, 12)}… in: ${html.slice(at - 80, at + 40)}`).toBe(-1);
      }
    }
    expect(html).not.toContain('ops@example.com');
    // The home folder, which holds the temporary folder on Windows and macOS.
    expect(html).not.toContain(os.homedir());
    expect(html).not.toContain(JSON.stringify(os.homedir()).slice(1, -1));
    expect(preview.findings.length).toBeGreaterThan(10);
    expect(preview.findings.some((f) => f.label && f.masked.includes(envValue))).toBe(false);
    const inside = dataOf(html);
    expect(inside.redacted).toBe(true);
    expect(inside.removed).toBe(preview.findings.reduce((n, f) => n + f.count, 0));
    expect(inside.detail.session.meta.file).toBe('');
    expect(Object.keys(inside.grammars)).toEqual(['shellscript']);
  });

  it('keeps everything when asked to, which is why it is not the default', async () => {
    const { html } = await buildExport(writeLog(), { redact: false }, files);
    expect(html).toContain(JSON.stringify(TOKENS['github-classic']!).slice(1, -1));
  });
});

describe('flightreel export', () => {
  const entry = (file: string, sessionId: string, mtimeMs: number) =>
    ({ file: { file, mtimeMs }, meta: { sessionId } }) as IndexEntry;
  const entries = [
    entry('/logs/a.jsonl', 'abcd-1111', 1),
    entry('/logs/b.jsonl', 'abcd-2222', 3),
    entry('/logs/c.jsonl', 'ef01-3333', 2),
  ];

  it('finds a session by path, id, start of an id, key or "latest"', () => {
    const files = (wanted: string) => findSession(entries, wanted).map((e) => e.file.file);
    expect(files('latest')).toEqual(['/logs/b.jsonl']);
    expect(files('/logs/c.jsonl')).toEqual(['/logs/c.jsonl']);
    expect(files('ABCD-1111')).toEqual(['/logs/a.jsonl']);
    expect(files('ef01')).toEqual(['/logs/c.jsonl']);
    expect(files('abcd')).toHaveLength(2);
    expect(files('ab')).toEqual([]);
    expect(files(sessionKey('/logs/a.jsonl'))).toEqual(['/logs/a.jsonl']);
  });

  it('saves the file and says what it removed', async () => {
    const claude = path.join(tmp, 'cli-claude');
    mkdirSync(path.join(claude, '-app'), { recursive: true });
    const log = path.join(claude, '-app', 'fake-secrets.jsonl');
    writeFileSync(log, readFileSync(writeLog().file));
    const none = path.join(tmp, 'none');
    const index = new SessionIndex({ roots: { claude, codex: none, gemini: none }, home: none });
    const lines: string[] = [];
    const out = path.join(tmp, 'out.html');
    const say = { out: (l: string) => lines.push(l), err: (l: string) => lines.push(l) };
    expect(await exportCommand(['fake', '-o', out], files, index, say)).toBe(0);
    expect(lines[0]).toBe(`Saved ${out}`);
    expect(lines.join('\n')).toMatch(/Removed \d+ secrets and personal details:/);
    expect(readFileSync(out, 'utf8')).not.toContain(TOKENS['github-classic']!);
    lines.length = 0;
    expect(await exportCommand(['nothing-like-it'], files, index, say)).toBe(1);
    expect(lines[0]).toMatch(/no session matches/);
    expect(await exportCommand([], files, index, say)).toBe(2);
  });
});
