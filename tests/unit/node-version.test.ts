import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MIN_NODE, tooOld } from '../../src/cli/node-version';

describe('Node.js version check', () => {
  it('asks for the same Node.js as package.json', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { engines: { node: string } };
    expect(pkg.engines.node).toBe(`>=${MIN_NODE}`);
  });

  it('finds versions older than the minimum', () => {
    for (const v of ['18.20.4', 'v20.19.0', '22.0.0', '22.17.9', '21.99.99']) {
      expect(tooOld(v, '22.18.0'), v).toBe(true);
    }
  });

  it('lets the minimum and newer versions run', () => {
    for (const v of ['22.18.0', 'v22.18.0', '22.18.1', '22.19.0', '23.0.0', '24.22.0', '30.1.2']) {
      expect(tooOld(v, '22.18.0'), v).toBe(false);
    }
  });

  it('lets an unknown version form run', () => {
    expect(tooOld('', '22.18.0')).toBe(false);
    expect(tooOld('nightly', '22.18.0')).toBe(false);
  });

  it('loads nothing else before the check', () => {
    // Anything imported statically by the entry point is loaded before the check runs.
    const entry = readFileSync('src/cli/index.ts', 'utf8');
    const imports = [...entry.matchAll(/^import\s.*?from\s+['"](.+?)['"]/gm)].map((m) => m[1]);
    expect(imports).toEqual(['./node-version.js']);
    expect(entry).toContain("await import('./main.js')");
  });
});
