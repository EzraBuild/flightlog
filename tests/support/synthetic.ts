import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Deterministic fake Claude Code sessions for tests and benchmarks. */

const WORDS = 'the parser reads each line then updates state and returns a result'.split(' ');
const uuid = (a: number, b: number) =>
  `${a.toString(16).padStart(8, '0')}-0000-4000-8000-${b.toString(16).padStart(12, '0')}`;

/** Records for a session with about `events` steps: prompts, messages, commands, edits, reads. */
export function syntheticRecords(seed: number, events: number): object[] {
  let ts = Date.parse('2026-06-01T08:00:00Z') + seed * 3_600_000;
  let n = 0;
  const cwd = `/home/dev/project-${seed % 12}`;
  const sessionId = uuid(seed, 0);
  const base = () => ({
    uuid: uuid(seed, ++n),
    sessionId,
    cwd,
    version: '2.1.340',
    gitBranch: 'main',
    timestamp: new Date((ts += 1_500 + ((n * 7919) % 9_000))).toISOString(),
  });
  const text = (len: number) =>
    Array.from({ length: len }, (_, i) => WORDS[(i * 7 + n + seed) % WORDS.length]).join(' ');
  const out: object[] = [];
  const assistant = (block: object) =>
    out.push({
      ...base(),
      type: 'assistant',
      message: {
        id: `msg_${seed}_${n}`,
        model: 'claude-opus-5-5',
        content: [block],
        usage: { input_tokens: 20, output_tokens: 150, cache_read_input_tokens: 40_000 },
      },
    });
  const tool = (name: string, input: object, content: string, extra: object, isError = false) => {
    const id = `toolu_${seed}_${n}`;
    assistant({ type: 'tool_use', id, name, input });
    const block = { type: 'tool_result', tool_use_id: id, content, is_error: isError };
    out.push({
      ...base(),
      type: 'user',
      message: { role: 'user', content: [block] },
      toolUseResult: extra,
    });
  };
  for (let i = 0; i < events; i++) {
    const file = `${cwd}/src/module-${i % 40}/file-${i % 90}.ts`;
    const k = i % 10;
    if (i % 50 === 0) {
      const content = `Task ${i / 50 + 1}: ${text(14)}`;
      out.push({ ...base(), type: 'user', message: { role: 'user', content } });
    } else if (k < 3) assistant({ type: 'text', text: text(20 + ((i * 13) % 120)) });
    else if (k < 6) {
      const failed = i % 37 === 0;
      const log = Array.from({ length: 4 + ((i * 11) % 60) }, (_, l) => `line ${l} ${text(8)}`);
      const output = (failed ? 'Exit code 1\n' : '') + log.join('\n');
      tool('Bash', { command: `pnpm test module-${i % 40}` }, output, {}, failed);
    } else if (k < 9) {
      const size = 2 + ((i * 5) % 14);
      const rows = Array.from({ length: size }, (_, l) => `const v${l} = '${text(3)}';`);
      const lines = [' // start', '-const old = 1;', ...rows.map((r) => '+' + r), ' // end'];
      const hunk = { oldStart: i + 1, oldLines: 3, newStart: i + 1, newLines: size + 2, lines };
      const input = { file_path: file, old_string: 'const old = 1;', new_string: rows.join('\n') };
      tool('Edit', input, 'updated', { filePath: file, structuredPatch: [hunk] });
    } else tool('Read', { file_path: file }, text(80), { type: 'text' });
  }
  return out;
}

export const toJsonl = (records: object[]): string =>
  records.map((r) => JSON.stringify(r)).join('\n') + '\n';

/** Write `count` sessions into a Claude Code style folder. Returns the total size in bytes. */
export function writeSessions(root: string, count: number, events: (i: number) => number): number {
  let bytes = 0;
  for (let i = 0; i < count; i++) {
    const dir = path.join(root, `-home-dev-project-${i % 12}`);
    mkdirSync(dir, { recursive: true });
    const text = toJsonl(syntheticRecords(i, events(i)));
    bytes += Buffer.byteLength(text);
    writeFileSync(path.join(dir, `${uuid(i, 0)}.jsonl`), text);
  }
  return bytes;
}
