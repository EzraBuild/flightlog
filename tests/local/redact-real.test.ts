/**
 * Local-only: redact every real session, then scan the result with gitleaks' own rules.
 * GITLEAKS_TOML=<gitleaks.toml> FLIGHTREEL_LOCAL=1 FLIGHTREEL_REPORT=<file> pnpm vitest run tests/local/redact-real.test.ts
 * Reports rule names, counts and shapes only, never values.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { redactSession } from '../../src/core/redact/redact';
import { entropy } from '../../src/core/redact/rules';
import { discoverSessions } from '../../src/node/discover';
import { OpenSession } from '../../src/node/open';

interface Leak {
  id: string;
  re: RegExp;
  entropy: number;
  keywords: string[];
}

/** Convert gitleaks rules (Go regular expressions) to JavaScript. */
function gitleaksRules(toml: string): { rules: Leak[]; failed: string[] } {
  const rules: Leak[] = [];
  const failed: string[] = [];
  for (const block of toml.split('[[rules]]').slice(1)) {
    const id = /^id = "(.+)"/m.exec(block)?.[1] ?? '?';
    const source = /^regex = '''([\s\S]*?)'''/m.exec(block)?.[1];
    if (!source) continue;
    let js = source
      .replaceAll('[[:alnum:]]', '[A-Za-z0-9]')
      .replaceAll('[:alnum:]', 'A-Za-z0-9')
      .replaceAll('\\z', '$')
      .replaceAll('(?P<', '(?<');
    // "(?i)" in the middle applies to the rest of its group.
    let flags = 'g';
    if (js.startsWith('(?i)')) {
      js = js.slice(4);
      flags = 'gi';
    } else if (js.includes('(?i)')) {
      js = js.replaceAll('(?i)', '');
      flags = 'gi';
    }
    try {
      const keywords = [
        ...(/^keywords = \[([\s\S]*?)\]/m.exec(block)?.[1] ?? '').matchAll(/"(.*?)"/g),
      ];
      rules.push({
        id,
        re: new RegExp(js, flags),
        entropy: Number(/^entropy = (.+)$/m.exec(block)?.[1] ?? 0),
        keywords: keywords.map((k) => k[1]!.toLowerCase()),
      });
    } catch {
      failed.push(id);
    }
  }
  return { rules, failed };
}

/**
 * Rules that also match harmless text. Their leftovers were checked by shape:
 * identifiers and file names, git hashes, code that builds a PEM block, `-u user:$VAR`.
 */
const AMBIGUOUS = new Set([
  'generic-api-key',
  'sourcegraph-access-token',
  'private-key',
  'linkedin-client-id',
  'curl-auth-user',
  'dropbox-api-token',
]);

const HOME_LEFT =
  /(?:[A-Za-z]:|\/[a-z])[\\/]+Users[\\/]+\w|(?<![\w.~)\]}-])\/(?:Users|home)\/(?!Shared)\w/;

const shape = (s: string) =>
  s
    .slice(0, 60)
    .replace(/[a-z]/g, 'a')
    .replace(/[A-Z]/g, 'A')
    .replace(/\d/g, '9')
    .replace(/(.)\1{3,}/g, '$1$1$1+');

function scan(text: string, rules: Leak[], add: (id: string, secret: string) => void): void {
  const lower = text.toLowerCase();
  for (const r of rules) {
    if (r.keywords.length && !r.keywords.some((k) => lower.includes(k))) continue;
    for (const m of text.matchAll(r.re)) {
      const secret = m.slice(1).find((g) => g) ?? m[0];
      if (entropy(secret) >= r.entropy) add(r.id, secret);
    }
  }
}

const toml = process.env.GITLEAKS_TOML;
describe.skipIf(process.env.FLIGHTREEL_LOCAL !== '1' || !toml)('redacting real sessions', () => {
  it('leaves nothing that gitleaks finds', { timeout: 60 * 60_000 }, async () => {
    const { rules, failed } = gitleaksRules(readFileSync(toml!, 'utf8'));
    const before: Record<string, number> = {};
    const after: Record<string, { n: number; shapes: string[] }> = {};
    const ours: Record<string, { unique: number; total: number }> = {};
    let sessions = 0;
    let slowest = { ms: 0, chars: 0 };
    let homes = 0;
    const times: number[][] = [];
    for (const f of await discoverSessions()) {
      const { session } = await OpenSession.open(f);
      const raw = JSON.stringify(session.steps);
      const t = performance.now();
      const out = redactSession(session);
      const ms = Math.round(performance.now() - t);
      if (ms > slowest.ms) slowest = { ms, chars: raw.length };
      for (const x of out.findings) {
        const o = (ours[x.rule] ??= { unique: 0, total: 0 });
        o.unique++;
        o.total += x.count;
      }
      scan(raw, rules, (id) => (before[id] = (before[id] ?? 0) + 1));
      const text = JSON.stringify(out.session);
      // Look at the strings themselves: in escaped JSON, a line break looks like a name.
      JSON.parse(text, (_, v) => {
        if (typeof v === 'string' && HOME_LEFT.test(v)) homes++;
        return v;
      });
      scan(text, rules, (id, secret) => {
        const a = (after[id] ??= { n: 0, shapes: [] });
        a.n++;
        const sh = shape(secret);
        if (a.shapes.length < 12 && !a.shapes.includes(sh)) a.shapes.push(sh);
      });
      sessions++;
      times.push([ms, Math.round(raw.length / 1e5) / 10, Math.round(performance.now() - t - ms)]);
      // Saved as it goes: the gitleaks scan is slow on large sessions.
      const report = { sessions, rules: rules.length, failed, slowest, homes, before, after, ours };
      const file = process.env.FLIGHTREEL_REPORT;
      if (file) writeFileSync(file, JSON.stringify({ ...report, 'ms,Mchars,scanMs': times }));
    }
    const specific = Object.keys(after).filter((id) => !AMBIGUOUS.has(id));
    expect(homes).toBe(0);
    expect(specific).toEqual([]);
  });
});
