/**
 * Local-only check: every kind of record in this machine's real logs also appears
 * in the test fixtures, so a new kind of record gets a test before it gets users.
 * Prints type names and counts only. Run with:
 * FLIGHTREEL_LOCAL=1 pnpm vitest run tests/local/shapes-real.test.ts
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentRoots, discoverSessions } from '../../src/node/discover';
import { readLines } from '../../src/node/lines';
import { listSubagents } from '../../src/node/subagents';

/** The kind of a record: its type, and the types of the blocks in it. Never content. */
function kinds(agent: string, line: string): string[] {
  let r: Record<string, unknown>;
  try {
    r = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return [];
  }
  if (agent === 'codex') {
    const p = (r.payload ?? {}) as Record<string, unknown>;
    return [`codex:${String(r.type)}/${String(p.type ?? '')}`];
  }
  const out = [`claude:${String(r.type)}${r.type === 'system' ? `/${String(r.subtype)}` : ''}`];
  const content = (r.message as { content?: unknown } | undefined)?.content;
  if (Array.isArray(content)) {
    for (const b of content as { type?: string }[]) out.push(`claude:${String(r.type)}.${b.type}`);
  } else if (typeof content === 'string') out.push(`claude:${String(r.type)}.string`);
  return out;
}

async function kindsIn(files: { agent: string; file: string }[]): Promise<Map<string, number>> {
  const seen = new Map<string, number>();
  const add = (k: string) => seen.set(k, (seen.get(k) ?? 0) + 1);
  for (const { agent, file } of files) {
    if (agent === 'gemini' && file.endsWith('.json')) {
      const data = JSON.parse(readFileSync(file, 'utf8')) as { messages?: { type: string }[] };
      for (const m of data.messages ?? []) add(`gemini:${m.type}`);
      continue;
    }
    await readLines(file, {
      push: (line: string) => {
        for (const k of kinds(agent, line)) add(k);
      },
    });
  }
  return seen;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.jsonl?$/.test(name)) out.push(p);
  }
  return out;
}

describe.skipIf(!process.env.FLIGHTREEL_LOCAL)('record kinds of real logs', () => {
  it('all appear in the fixtures', { timeout: 30 * 60_000 }, async () => {
    const files: { agent: string; file: string }[] = [];
    for (const f of await discoverSessions(agentRoots())) {
      files.push(f);
      if (f.agent !== 'claude-code') continue;
      for (const s of await listSubagents(f.file)) files.push({ agent: f.agent, file: s.file });
    }
    const real = await kindsIn(files);
    const root = path.join(import.meta.dirname, '../fixtures');
    const agentOf = (f: string) =>
      f.includes(`${path.sep}codex${path.sep}`)
        ? 'codex'
        : f.includes(`${path.sep}gemini${path.sep}`)
          ? 'gemini'
          : 'claude-code';
    const fixtures = await kindsIn(walk(root).map((file) => ({ file, agent: agentOf(file) })));
    const missing = [...real].filter(([k]) => !fixtures.has(k));
    console.log({ realKinds: real.size, fixtureKinds: fixtures.size, missing });
    expect(missing).toEqual([]);
  });
});
