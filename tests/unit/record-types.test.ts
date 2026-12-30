import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { labelOf } from '../../src/core/describe';
import { computeStats } from '../../src/core/stats';
import { loadSession } from '../../src/node/load';

const file = path.join(
  import.meta.dirname,
  '../fixtures/claude/-home-dev-records/22222222-3333-4444-5555-666666666666.jsonl',
);

describe('every kind of record seen in real Claude Code logs', () => {
  it('parses without unknown cards or damaged lines', async () => {
    const s = await loadSession({ agent: 'claude-code', file, idHint: 'records' });
    expect(s.warnings.corruptLines).toBe(0);
    expect(s.warnings.unknownRecords).toBe(0);
    expect(s.steps.filter((x) => x.kind === 'unknown')).toEqual([]);
    for (const type of [
      'mode',
      'api-request-blob',
      'call-started',
      'attachment',
      'continued-in',
      'declined-call',
    ]) {
      expect(s.warnings.skipped[type], type).toBeGreaterThan(0);
    }
    expect(s.meta.title).toBe('Tidy up the config loader.');
  });

  it('shows a declined call once, as declined with the reason, and not as an error', async () => {
    const s = await loadSession({ agent: 'claude-code', file, idHint: 'records' });
    expect(s.warnings.skipped['declined-call']).toBe(2);
    const deploys = s.steps.filter((x) => x.kind === 'tool' && x.toolId === 'toolu_deploy');
    expect(deploys).toHaveLength(1);
    expect(deploys[0]).toMatchObject({
      name: 'Bash',
      status: 'declined',
      declinedBy: 'auto-mode',
      output: { text: 'The tool call was declined: deploying needs approval.' },
    });
    // It never ran, so it has no run time and no exit code.
    expect(deploys[0]).not.toHaveProperty('durationMs');
    expect(deploys[0]).not.toHaveProperty('exitCode');
    expect(computeStats(s.steps)).toMatchObject({ declined: 1, errors: 0, commands: 0 });
  });

  it('shows the system events people need, with a clear name, and skips the rest', async () => {
    const s = await loadSession({ agent: 'claude-code', file, idHint: 'records' });
    const events = s.steps
      .filter((x) => x.kind === 'system')
      .map((x) => [labelOf(x), x.kind === 'system' ? x.level : '']);
    expect(events).toEqual([
      ['Note', 'info'],
      ['Output', 'info'],
      ['Scheduled', 'info'],
      ['Model switch', 'warning'],
      ['Refused', 'warning'],
      ['API error', 'warning'],
    ]);
    const error = s.steps.find((x) => x.kind === 'system' && x.subtype === 'api-error');
    expect(error).toMatchObject({ text: { text: 'API error, retry 2 of 10' } });
    for (const subtype of ['turn_duration', 'away_summary', 'stop_hook_summary', 'bridge_status']) {
      expect(s.warnings.skipped[`system:${subtype}`], subtype).toBe(1);
    }
  });
});
