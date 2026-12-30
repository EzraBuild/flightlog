import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Session, Step, ToolStep } from '../../src/core/model';
import { loadSession } from '../../src/node/load';

const FIXTURE = path.join(
  import.meta.dirname,
  '../fixtures/claude/-home-dev-acme-api/11111111-2222-3333-4444-555555555555.jsonl',
);

let session: Session;
const tools = () => session.steps.filter((s): s is ToolStep => s.kind === 'tool');
const tool = (id: string) => tools().find((t) => t.toolId === id)!;
const kinds = (steps: Step[]) => steps.map((s) => s.kind);

beforeAll(async () => {
  session = await loadSession({ agent: 'claude-code', file: FIXTURE, idHint: 'hint' });
});

describe('Claude Code parser', () => {
  it('reads session metadata', () => {
    const m = session.meta;
    expect(m.id).toBe('claude-code:11111111-2222-3333-4444-555555555555');
    expect(m.cwd).toBe('/home/dev/acme-api');
    expect(m.gitBranch).toBe('main');
    expect(m.agentVersion).toBe('2.1.340');
    expect(m.models).toEqual(['claude-opus-5-5', 'claude-haiku-5-5']);
    expect(m.recordedCostUsd).toBeCloseTo(0.4213);
    expect(m.prLinks).toEqual(['https://github.com/acme/api/pull/42']);
    expect(m.startedAt).toBe(Date.parse('2026-11-02T09:00:01.000Z'));
    expect(m.endedAt).toBeGreaterThan(m.startedAt!);
  });

  it('prefers the custom title over the agent title and the first prompt', () => {
    expect(session.meta.title).toBe('Rate limit login');
    expect(session.meta.titleSource).toBe('custom');
  });

  it('strips harness reminders from prompts and skips meta messages', () => {
    const prompts = session.steps.filter((s) => s.kind === 'prompt');
    expect(prompts[0]!.kind === 'prompt' && prompts[0]!.text.text).toBe(
      'Add rate limiting to the login endpoint.',
    );
    expect(session.warnings.skipped['user:meta']).toBe(1);
  });

  it('turns slash commands, local output and interrupts into the right steps', () => {
    const cmd = session.steps.find((s) => s.kind === 'prompt' && s.command === '/model');
    expect(cmd && cmd.kind === 'prompt' && cmd.text.text).toBe('/model opus');
    expect(session.steps.some((s) => s.kind === 'system' && s.subtype === 'local-command')).toBe(
      true,
    );
    expect(session.steps.some((s) => s.kind === 'system' && s.subtype === 'interrupted')).toBe(
      true,
    );
    const img = session.steps.find((s) => s.kind === 'prompt' && s.images > 0);
    expect(img).toBeDefined();
  });

  it('matches tool calls to results with status, exit code and duration', () => {
    expect(tool('toolu_bash1')).toMatchObject({
      category: 'bash',
      title: 'ls src/auth',
      status: 'ok',
      exitCode: 0,
      output: { text: 'login.ts\nsession.ts' },
    });
    expect(tool('toolu_bash1').durationMs).toBe(3000);
    expect(tool('toolu_bash2')).toMatchObject({ status: 'error', exitCode: 1 });
    expect(tool('toolu_read1')).toMatchObject({ category: 'read', title: 'src/auth/login.ts' });
    expect(tool('toolu_edit1')).toMatchObject({ category: 'edit', title: 'src/auth/login.ts' });
    expect(tool('toolu_write1')).toMatchObject({ category: 'write', title: 'src/auth/limit.ts' });
    expect(session.warnings.orphanResults).toBe(0);
  });

  it('de-duplicates usage of streamed assistant lines by message id', () => {
    const withUsage = session.steps.filter((s) => s.agentId === undefined && s.usage);
    // msg_01 is split over 3 lines (thinking, text, tool): usage counted once, last value wins.
    const first = withUsage[0]!;
    expect(first.kind).toBe('message');
    expect(first.usage).toMatchObject({
      input: 10,
      output: 80,
      cacheRead: 1000,
      cacheWrite1h: 2000,
    });
    const msg01Steps = session.steps.filter(
      (s) => s.ts !== null && s.ts <= first.ts! + 4000 && s.usage,
    );
    expect(msg01Steps).toHaveLength(1);
  });

  it('attaches the subagent transcript to its Agent call', () => {
    const agent = tool('toolu_agent1');
    expect(agent.category).toBe('agent');
    expect(agent.subagent?.agentId).toBe('a1b2c3d4e5f6a7b8c');
    expect(kinds(agent.subagent!.steps)).toEqual(['prompt', 'tool']);
    const fetch = agent.subagent!.steps[1] as ToolStep;
    expect(fetch).toMatchObject({
      name: 'WebFetch',
      category: 'web',
      status: 'ok',
      agentId: 'a1b2c3d4e5f6a7b8c',
    });
  });

  it('marks compaction and keeps the summary as detail', () => {
    const c = session.steps.find((s) => s.kind === 'system' && s.subtype === 'compact');
    expect(c && c.kind === 'system' && c.text.text).toContain('Summary: added rate limiting.');
    expect(session.steps.some((s) => s.kind === 'system' && s.subtype === 'api-error')).toBe(true);
  });

  it('never crashes on unknown records or corrupt lines', () => {
    const unknown = session.steps.filter((s) => s.kind === 'unknown');
    expect(unknown.map((u) => u.kind === 'unknown' && u.recordType).sort()).toEqual([
      'assistant/hologram',
      'hologram-event',
    ]);
    expect(session.warnings.corruptLines).toBe(1);
    expect(session.warnings.skipped['telemetry-ledger']).toBe(1);
    expect(session.warnings.skipped['file-history-snapshot']).toBe(1);
  });
});

describe('Claude Code parser edge cases', () => {
  it('tells calls that never ran or were stopped from failed ones', async () => {
    const { ClaudeParser, denialOf } = await import('../../src/core/parse/claude');
    expect(denialOf('user-rejected')).toEqual({ status: 'declined', by: 'person' });
    expect(denialOf('automode-blocked')).toEqual({ status: 'declined', by: 'auto-mode' });
    expect(denialOf('automode-unavailable')).toEqual({
      status: 'declined',
      by: 'auto-mode-unavailable',
    });
    expect(denialOf('permission-rule')).toEqual({ status: 'declined', by: 'rule' });
    expect(denialOf('a-newer-kind')).toEqual({ status: 'declined', by: 'other' });
    expect(denialOf('interrupted')).toEqual({ status: 'interrupted' });
    expect(denialOf('cancelled')).toEqual({ status: 'interrupted' });
    for (const none of [undefined, null, '', 3, {}]) expect(denialOf(none)).toBeNull();

    const p = new ClaudeParser({ file: 'x.jsonl', fallbackSessionId: 'abc' });
    const line = (o: object) => p.push(JSON.stringify({ sessionId: 'abc', ...o }), 1);
    const call = (id: string, sec: number) =>
      line({
        type: 'assistant',
        uuid: `a-${id}`,
        timestamp: `2026-01-01T00:00:${String(sec).padStart(2, '0')}Z`,
        message: {
          id: `m-${id}`,
          role: 'assistant',
          content: [{ type: 'tool_use', id, name: 'Bash', input: { command: `run ${id}` } }],
        },
      });
    const result = (id: string, sec: number, extra: object) =>
      line({
        type: 'user',
        uuid: `u-${id}`,
        timestamp: `2026-01-01T00:00:${String(sec).padStart(2, '0')}Z`,
        message: {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: id, content: 'Exit code 1', is_error: true },
          ],
        },
        toolUseResult: 'Error',
        ...extra,
      });
    call('t1', 1);
    result('t1', 9, { toolDenialKind: 'user-rejected' });
    call('t2', 10);
    result('t2', 11, { toolDenialKind: 'interrupted' });
    call('t3', 12);
    result('t3', 13, {});
    const tools = p.finish().steps.filter((s): s is ToolStep => s.kind === 'tool');
    expect(tools.map((t) => [t.status, t.declinedBy, t.exitCode, t.durationMs])).toEqual([
      ['declined', 'person', undefined, undefined],
      ['interrupted', undefined, 1, 1000],
      ['error', undefined, 1, 1000],
    ]);
  });

  it('names a session that only ran a slash command', async () => {
    const { ClaudeParser } = await import('../../src/core/parse/claude');
    const p = new ClaudeParser({ file: 'x.jsonl', fallbackSessionId: 'abc' });
    p.push(
      JSON.stringify({
        type: 'user',
        uuid: 'u1',
        timestamp: '2026-01-01T00:00:00Z',
        sessionId: 'abc',
        message: {
          role: 'user',
          content: '<command-name>/model</command-name><command-args>opus</command-args>',
        },
      }),
      1,
    );
    expect(p.finish().meta.title).toBe('/model opus');
  });

  it('reports an empty file as an untitled session, not an error', async () => {
    const { ClaudeParser } = await import('../../src/core/parse/claude');
    const s = new ClaudeParser({ file: 'x.jsonl', fallbackSessionId: 'abc' }).finish();
    expect(s.meta.title).toBe('Untitled session');
    expect(s.steps).toEqual([]);
  });
});
