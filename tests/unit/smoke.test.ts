import { describe, expect, it } from 'vitest';
import { VERSION } from '../../src/core/version';

describe('smoke', () => {
  it('has a semver version', () => {
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });
});
