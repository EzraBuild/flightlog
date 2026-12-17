import { describe, expect, it } from 'vitest';
import {
  formatCompact,
  formatDay,
  formatDuration,
  formatTime,
  formatUsd,
  tildePath,
} from '../../src/core/format';

describe('format', () => {
  it.each([
    [0, '0s'],
    [59_400, '59s'],
    [59_600, '1m 00s'],
    [200_000, '3m 20s'],
    [3_900_000, '1h 05m'],
    [400 * 3_600_000, '400h 00m'],
  ])('duration %d -> %s', (ms, text) => expect(formatDuration(ms)).toBe(text));

  it.each([
    [0, '$0.00'],
    [0.004, '<$0.01'],
    [0.456, '$0.46'],
    [12.3, '$12.30'],
    [1234.5, '$1,235'],
  ])('cost %d -> %s', (usd, text) => expect(formatUsd(usd)).toBe(text));

  it.each([
    [950, '950'],
    [12_340, '12.3K'],
    [735_512, '736K'],
    [4_123_000, '4.12M'],
    [2_000_000_000, '2B'],
  ])('tokens %d -> %s', (n, text) => expect(formatCompact(n)).toBe(text));

  it('shows the year only when it is not this year', () => {
    const now = new Date(2026, 11, 17).getTime();
    expect(formatDay(new Date(2026, 5, 3).getTime(), now)).toBe('Jun 3');
    expect(formatDay(new Date(2025, 5, 3).getTime(), now)).toBe('Jun 3, 2025');
    expect(formatTime(new Date(2026, 5, 3, 0, 5).getTime())).toBe('00:05');
  });

  it.each([
    ['/home/dev/app', '/home/dev', '~/app'],
    ['/home/dev', '/home/dev', '~'],
    ['/home/developer/app', '/home/dev', '/home/developer/app'],
    ['c:\\Users\\Dev\\app', 'C:\\Users\\dev', '~/app'],
    ['/Home/dev/app', '/home/dev', '/Home/dev/app'],
  ])('path %s in %s -> %s', (p, home, text) => expect(tildePath(p, home)).toBe(text));
});
