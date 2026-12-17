/**
 * Local-only check: recount tool calls, line changes, tokens and subagents
 * straight from the raw Claude Code logs, without our parser, and compare.
 * Run with: FLIGHTREEL_LOCAL=1 FLIGHTREEL_REPORT=<file> pnpm vitest run tests/local/raw-recount.test.ts
 * Writes counts only, never session content.
 */
import { createReadStream, existsSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Step } from '../../src/core/model';
import { discoverSessions } from '../../src/node/discover';
import { loadSession } from '../../src/node/load';

const enabled = process.env.FLIGHTREEL_LOCAL === '1';

interface Counts {
  agents: number;
  tools: number;
  added: number;
  removed: number;
  outputTokens: number;
}

/** Split on \\n only. node:readline also splits on U+2028, which is legal inside JSON strings. */
async function* lines(file: string): AsyncGenerator<string> {
  let rest = '';
  for await (const chunk of createReadStream(file, { encoding: 'utf8' })) {
    const parts = (rest + chunk).split('\n');
    rest = parts.pop() ?? '';
    yield* parts;
  }
  if (rest) yield rest;
}

async function rawCounts(file: string): Promise<Counts> {
  const dir = path.join(file.replace(/\.jsonl$/, ''), 'subagents');
  const subs = existsSync(dir) ? readdirSync(dir).filter((f) => /^agent-.*\.jsonl$/.test(f)) : [];
  const uuids = new Set<string>();
  const tools = new Set<string>();
  const output = new Map<string, number>();
  const c: Counts = { agents: subs.length, tools: 0, added: 0, removed: 0, outputTokens: 0 };
  for (const f of [file, ...subs.map((s) => path.join(dir, s))]) {
    for await (const line of lines(f)) {
      if (line.startsWith('{"type":"') && !/^\{"type":"(user|assistant)"/.test(line)) continue;
      let r;
      try {
        r = JSON.parse(line);
      } catch {
        continue;
      }
      if ((r.type !== 'user' && r.type !== 'assistant') || uuids.has(r.uuid)) continue;
      uuids.add(r.uuid);
      if (r.type === 'assistant') {
        for (const b of Array.isArray(r.message?.content) ? r.message.content : []) {
          if (b.type === 'tool_use' || b.type === 'server_tool_use') tools.add(b.id);
        }
        const out = r.message?.usage?.output_tokens;
        // Streamed lines repeat a growing total: the largest is the final one.
        if (out) output.set(r.message.id, Math.max(out, output.get(r.message.id) ?? 0));
        continue;
      }
      const t = r.toolUseResult;
      if (!Array.isArray(t?.structuredPatch)) continue;
      if (t.type === 'create') {
        const text: string = t.content ?? '';
        if (text) c.added += text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
      } else {
        for (const l of t.structuredPatch.flatMap((h: { lines: string[] }) => h.lines)) {
          if (l[0] === '+') c.added++;
          else if (l[0] === '-') c.removed++;
        }
      }
    }
  }
  c.tools = tools.size;
  for (const v of output.values()) c.outputTokens += v;
  return c;
}

function ourCounts(steps: Step[], c: Counts): Counts {
  for (const s of steps) {
    c.outputTokens += s.usage?.output ?? 0;
    if (s.kind !== 'tool') continue;
    if (s.subagent?.link !== 'unmatched') c.tools++;
    if (s.category === 'edit' || s.category === 'write') {
      for (const ch of s.changes) {
        // No original and no patch in the log: we show an estimate, the raw count has none.
        if (ch.approx) continue;
        c.added += ch.added;
        c.removed += ch.removed;
      }
    }
    if (s.subagent?.steps.length) c.agents++;
    if (s.subagent) ourCounts(s.subagent.steps, c);
  }
  return c;
}

describe.skipIf(!enabled)('recount from raw logs', () => {
  it('matches tool calls, lines, tokens and subagents', { timeout: 30 * 60_000 }, async () => {
    const keys = ['agents', 'tools', 'added', 'removed', 'outputTokens'] as const;
    const off: Record<string, unknown>[] = [];
    const total = { raw: {} as Record<string, number>, ours: {} as Record<string, number> };
    let sessions = 0;
    let unmatched = 0;
    for (const f of await discoverSessions()) {
      if (f.agent !== 'claude-code') continue;
      sessions++;
      const raw = await rawCounts(f.file);
      const s = await loadSession({ agent: f.agent, file: f.file, idHint: f.idHint });
      const ours = ourCounts(s.steps, {
        agents: 0,
        tools: 0,
        added: 0,
        removed: 0,
        outputTokens: 0,
      });
      const note = s.warnings.notes.find((n) => n.includes('no matching tool call'));
      unmatched += note ? Number.parseInt(note, 10) : 0;
      const diff: Record<string, unknown> = {};
      for (const k of keys) {
        total.raw[k] = (total.raw[k] ?? 0) + raw[k];
        total.ours[k] = (total.ours[k] ?? 0) + ours[k];
        if (raw[k] !== ours[k]) diff[k] = { raw: raw[k], ours: ours[k] };
      }
      if (Object.keys(diff).length) off.push({ mb: Math.round(f.size / 1e6), ...diff });
    }
    const out = process.env.FLIGHTREEL_REPORT;
    if (out) writeFileSync(out, JSON.stringify({ sessions, unmatched, total, off }, null, 1));
    expect(off).toEqual([]);
  });

  it('matches the token totals Codex records', { timeout: 10 * 60_000 }, async () => {
    const off: object[] = [];
    let sessions = 0;
    for (const f of await discoverSessions()) {
      if (f.agent !== 'codex') continue;
      let raw = 0;
      for await (const line of lines(f.file)) {
        if (!line.includes('"token_count"')) continue;
        const info = JSON.parse(line).payload?.info;
        // Totals are cumulative: the largest one is the session total.
        raw = Math.max(raw, info?.total_token_usage?.output_tokens ?? 0);
      }
      const s = await loadSession({ agent: f.agent, file: f.file, idHint: f.idHint });
      const zero = { agents: 0, tools: 0, added: 0, removed: 0, outputTokens: 0 };
      const ours = ourCounts(s.steps, zero).outputTokens;
      sessions++;
      if (ours !== raw) off.push({ raw, ours });
    }
    const out = process.env.FLIGHTREEL_REPORT;
    if (out) writeFileSync(`${out}.codex.json`, JSON.stringify({ sessions, off }));
    expect(off).toEqual([]);
  });
});
