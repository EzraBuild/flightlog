import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { agentRoots, discoverSessions } from '../../src/node/discover';
import { scanSession } from '../../src/node/scan';
import { DEMO_NOW, demoFolders, writeDemoHome } from '../support/demo-home';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'flightreel-demo-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('demo sessions', () => {
  it('are read completely, for every agent', async () => {
    const files = writeDemoHome(tmp);
    const home = demoFolders(tmp);
    const roots = agentRoots({
      CLAUDE_CONFIG_DIR: home.claude,
      CODEX_HOME: home.codex,
      GEMINI_CLI_HOME: home.gemini,
    });
    const found = await discoverSessions(roots);
    expect(found.map((f) => f.file).sort()).toEqual([...files].sort());
    let unknown = 0;
    for (const f of found) {
      const { meta, stats, corruptLines, unknownRecords } = await scanSession(f);
      unknown += unknownRecords;
      expect(corruptLines).toBe(0);
      expect(meta.title).not.toBe('');
      // Gemini keeps the folder outside its log.
      expect(meta.cwd, f.agent).toMatch(/^\/home\/dev\/[a-z-]+$/);
      expect(meta.endedAt).toBeLessThanOrEqual(DEMO_NOW);
      expect(stats.toolCalls).toBeGreaterThan(0);
      expect(Object.keys(stats.usage)).not.toHaveLength(0);
    }
    expect(unknown).toBe(1); // On purpose, in the session written out by hand.
    expect(new Set(found.map((f) => f.agent)).size).toBe(3);
  });
});
