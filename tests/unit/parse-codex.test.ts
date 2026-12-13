import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ToolStep } from '../../src/core/model';
import { parseCodexOutput } from '../../src/core/parse/codex';
import { loadSession } from '../../src/node/load';

const dir = path.join(import.meta.dirname, '../fixtures/codex');
const CURRENT = path.join(
  dir,
  '2026/11/03/rollout-2026-11-03T14-00-00-019a0000-1111-7222-8333-944455556666.jsonl',
);
const LEGACY = path.join(
  dir,
  '2025/05/01/rollout-2025-05-01T10-00-00-0196aaaa-bbbb-7ccc-8ddd-eeeeffff0000.jsonl',
);

describe('Codex parser (current format)', async () => {
  const s = await loadSession({ agent: 'codex', file: CURRENT });
  const tools = s.steps.filter((x): x is ToolStep => x.kind === 'tool');

  it('reads session metadata', () => {
    expect(s.meta.id).toBe('codex:019a0000-1111-7222-8333-944455556666');
    expect(s.meta.cwd).toBe('C:\\Users\\dev\\projects\\shop');
    expect(s.meta.gitBranch).toBe('feature/cart');
    expect(s.meta.agentVersion).toBe('0.116.0');
    expect(s.meta.models).toEqual(['gpt-5.3-codex']);
    expect(s.meta.title).toBe('Fix the cart total rounding bug');
  });

  it('keeps one prompt per user message and drops injected context', () => {
    const prompts = s.steps.filter((x) => x.kind === 'prompt');
    expect(prompts).toHaveLength(1);
    expect(s.warnings.skipped['user:injected']).toBe(1);
    expect(s.warnings.skipped['message:developer']).toBe(1);
  });

  it('shows reasoning summaries and hides encrypted-only reasoning', () => {
    expect(s.steps.filter((x) => x.kind === 'thinking')).toHaveLength(1);
    expect(s.warnings.skipped['reasoning:hidden']).toBe(1);
  });

  it('parses shell calls, exit codes and durations', () => {
    expect(tools[0]).toMatchObject({
      name: 'shell_command',
      category: 'bash',
      title: 'rg -n "total" src/cart.ts',
      status: 'ok',
      exitCode: 0,
      durationMs: 400,
      output: { text: '12:  return Math.round(total);\n' },
    });
    const failed = tools.find((t) => t.toolId === 'call_3')!;
    expect(failed).toMatchObject({ status: 'error', exitCode: 1, durationMs: 2100 });
  });

  it('parses apply_patch calls', () => {
    const patch = tools.find((t) => t.name === 'apply_patch')!;
    expect(patch).toMatchObject({
      category: 'edit',
      title: 'src/cart.ts',
      status: 'ok',
      exitCode: 0,
    });
  });

  it('counts tokens from total deltas and ignores repeated token events', () => {
    const usages = s.steps.filter((x) => x.usage).map((x) => x.usage!);
    expect(usages).toHaveLength(2);
    expect(usages[0]).toMatchObject({ input: 2230, cacheRead: 8960, output: 260, reasoning: 159 });
    expect(usages[1]).toMatchObject({ input: 11810 - 11040, cacheRead: 11040, output: 140 });
  });

  it('keeps one assistant message although Codex records it twice', () => {
    expect(s.steps.filter((x) => x.kind === 'message')).toHaveLength(1);
  });

  it('shows unknown items and survives a corrupt line', () => {
    expect(
      s.steps.filter((x) => x.kind === 'unknown').map((x) => x.kind === 'unknown' && x.recordType),
    ).toEqual(['response_item/quantum_call']);
    expect(s.warnings.corruptLines).toBe(1);
    expect(s.steps.some((x) => x.kind === 'system' && x.subtype === 'interrupted')).toBe(true);
  });
});

describe('Codex parser (legacy format)', async () => {
  const s = await loadSession({ agent: 'codex', file: LEGACY });
  const tools = s.steps.filter((x): x is ToolStep => x.kind === 'tool');

  it('reads the header line and bare items', () => {
    expect(s.meta.sessionId).toBe('0196aaaa-bbbb-7ccc-8ddd-eeeeffff0000');
    expect(s.warnings.formatVersion).toBe('legacy');
    expect(s.steps.map((x) => x.kind)).toEqual(['prompt', 'tool', 'tool', 'message']);
  });

  it('unwraps bash -lc and shell apply_patch', () => {
    expect(tools[0]).toMatchObject({ title: 'ls -la', status: 'ok', exitCode: 0, durationMs: 50 });
    expect(tools[1]).toMatchObject({ name: 'apply_patch', category: 'edit', title: 'NOTES.md' });
  });
});

describe('parseCodexOutput', () => {
  it('handles the three output formats', () => {
    expect(parseCodexOutput('Exit code: 2\nWall time: 1 seconds\nOutput:\nboom')).toEqual({
      text: 'boom',
      exitCode: 2,
      durationMs: 1000,
    });
    expect(
      parseCodexOutput('{"output":"ok","metadata":{"exit_code":0,"duration_seconds":0.25}}'),
    ).toEqual({
      text: 'ok',
      exitCode: 0,
      durationMs: 250,
    });
    expect(parseCodexOutput('plain text')).toEqual({ text: 'plain text' });
    expect(parseCodexOutput('{not json')).toEqual({ text: '{not json' });
  });
});
