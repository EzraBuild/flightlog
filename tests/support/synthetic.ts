import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { syntheticRecords, toJsonl, uuid } from './records';

export { syntheticRecords, toJsonl };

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
