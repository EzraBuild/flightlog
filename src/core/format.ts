/** Numbers and dates as the viewer shows them. English everywhere, so exports look the same. */

const LOCALE = 'en-US';
const whole = new Intl.NumberFormat(LOCALE);
const compact = new Intl.NumberFormat(LOCALE, {
  notation: 'compact',
  maximumSignificantDigits: 3,
});

export const formatCount = (n: number): string => whole.format(n);

/** 950, 12.3K, 735K, 4.12M: never more than three digits. */
export const formatCompact = (n: number): string => compact.format(n);

export function formatUsd(usd: number): string {
  if (usd === 0) return '$0.00';
  if (usd < 0.01) return '<$0.01';
  if (usd < 1_000) return `$${usd.toFixed(2)}`;
  return `$${whole.format(Math.round(usd))}`;
}

/** 42s, 3m 20s, 1h 05m */
export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1_000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (m < 60) return `${m}m ${pad(s % 60)}s`;
  return `${whole.format(Math.floor(m / 60))}h ${pad(m % 60)}m`;
}

const dayThisYear = new Intl.DateTimeFormat(LOCALE, { month: 'short', day: 'numeric' });
const dayOtherYear = new Intl.DateTimeFormat(LOCALE, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
const clock = new Intl.DateTimeFormat(LOCALE, {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function formatDay(ts: number, now = Date.now()): string {
  const thisYear = new Date(ts).getFullYear() === new Date(now).getFullYear();
  return (thisYear ? dayThisYear : dayOtherYear).format(ts);
}
export const formatTime = (ts: number): string => clock.format(ts);

/** Show a path inside the home folder as `~/...`. */
export function tildePath(path: string, home: string): string {
  const norm = (p: string) => p.replaceAll('\\', '/').replace(/\/+$/, '');
  const p = norm(path);
  const h = norm(home);
  const windows = /^[a-z]:\//i.test(h);
  const same = (a: string, b: string) => (windows ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (!h || !same(p.slice(0, h.length), h)) return p;
  if (p.length === h.length) return '~';
  return p[h.length] === '/' ? `~${p.slice(h.length)}` : p;
}
