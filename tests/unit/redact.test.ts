import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Session, Step, ToolStep } from '../../src/core/model';
import { redactSession, Redactor, type RedactOptions } from '../../src/core/redact/redact';
import { hintsIn, RULES } from '../../src/core/redact/rules';
import { loadSession } from '../../src/node/load';
import { an, hex, IN_CONTEXT, privateKey, TOKENS, word } from '../support/fake-secrets';

const clean = (text: string, opts?: RedactOptions) => new Redactor(opts).text(text);

const session = (...steps: Step[]): Session => ({
  meta: {
    id: 'claude-code:x',
    agent: 'claude-code',
    sessionId: 'x',
    file: '/home/jordan/.claude/projects/-home-jordan-shop/x.jsonl',
    cwd: '/home/jordan/shop',
    cwds: ['/home/jordan/shop'],
    gitBranch: 'main',
    title: 'Fix login',
    titleSource: 'prompt',
    startedAt: 1,
    endedAt: 2,
    models: ['claude-opus-5-5'],
    agentVersion: '2.1.340',
    prLinks: [],
  },
  steps,
  warnings: {
    corruptLines: 0,
    corruptLineNumbers: [],
    unknownRecords: 0,
    skipped: {},
    orphanResults: 0,
    notes: [],
  },
});
let n = 0;
const tool = (over: Partial<ToolStep>): ToolStep => ({
  kind: 'tool',
  id: `s${n++}`,
  ts: 1,
  toolId: `t${n}`,
  name: 'Bash',
  category: 'bash',
  title: '',
  input: { text: '' },
  status: 'ok',
  changes: [],
  ...over,
});
const diff = (file: string, lines: string[]) => ({
  path: file,
  op: 'modify' as const,
  added: lines.length,
  removed: 0,
  source: 'patch' as const,
  hunks: [{ oldStart: 1, oldLines: 0, newStart: 1, newLines: lines.length, lines }],
});
const dump = (s: unknown) => JSON.stringify(s);

describe('tokens with their own shape', () => {
  const forms: [string, (s: string) => string][] = [
    ['alone', (s) => s],
    ['in a sentence', (s) => `Use ${s}, then retry.`],
    ['in quotes', (s) => `x = "${s}"`],
    ['in backticks', (s) => `set \`${s}\` first`],
    ['as an added line', (s) => `+${s}`],
    ['after a line number', (s) => `   12\t${s}`],
    ['in escaped JSON', (s) => JSON.stringify(JSON.stringify({ a: `${s}\n` }))],
    ['after an escaped line break', (s) => JSON.stringify(`a\n${s}\tb`)],
    ['after a double-escaped line break', (s) => JSON.stringify(JSON.stringify(`a\n${s}`))],
    ['after a colour code', (s) => `\u001b[1;32m${s}\u001b[0m`],
    ['URL-encoded', (s) => `redirect=x%3D${s}%26b`],
    ['in a URL', (s) => `https://${s.includes('/') ? '' : 'x.dev/?q='}${s}`],
    ['before a line break', (s) => `${s}\nnext`],
  ];
  it.each(Object.entries(TOKENS))('%s', (_, secret) => {
    for (const [form, wrap] of forms) {
      const out = clean(wrap(secret));
      expect(out, form).not.toContain(secret);
      // Not just shortened: no long piece of it may be left over.
      expect(out, form).not.toContain(secret.slice(-12));
    }
  });
});

describe('secrets known by their context', () => {
  it.each(IN_CONTEXT)('%s', (_, text, secret) => {
    expect(clean(text)).not.toContain(secret);
    expect(clean('+' + text)).not.toContain(secret);
    const twice = JSON.stringify(JSON.stringify(`x\n${text}\n`));
    expect(clean(JSON.stringify(text))).not.toContain(JSON.stringify(secret).slice(1, -1));
    expect(clean(twice)).not.toContain(secret);
  });
});

describe('private keys', () => {
  const key = privateKey();
  const body = key.slice(1, -1);
  const leaks = (out: string) => body.filter((l) => out.includes(l.slice(0, 20)));

  it('removes a key in plain text, in diffs, in file reads and in JSON', () => {
    expect(leaks(clean(key.join('\n')))).toEqual([]);
    expect(leaks(clean(key.map((l) => '+' + l).join('\n')))).toEqual([]);
    expect(
      leaks(clean(key.map((l, i) => `${String(i + 1).padStart(6)}\t${l}`).join('\n'))),
    ).toEqual([]);
    expect(leaks(clean(JSON.stringify({ key: key.join('\n') })))).toEqual([]);
  });

  it('removes a key whose end was cut off', () => {
    expect(leaks(clean(key.slice(0, 5).join('\n')))).toEqual([]);
  });

  it('keeps the number of lines and the text after the key', () => {
    const text = ['before', ...key, 'after'].join('\n');
    const out = clean(text).split('\n');
    expect(out).toHaveLength(text.split('\n').length);
    expect([out[0], out.at(-1)]).toEqual(['before', 'after']);
  });

  it('leaves code that only mentions the marker', () => {
    const code = `if (pem.startsWith('${key[0]}')) {\n  return parse(pem);\n}`;
    expect(clean(code)).toBe(code);
  });
});

describe('personal data', () => {
  it('replaces home folders written by any system', () => {
    const cases: [string, string][] = [
      ['C:\\Users\\jordan\\shop\\a.ts', '~\\shop\\a.ts'],
      ['C:\\\\Users\\\\jordan\\\\shop', '~\\\\shop'],
      ['c:/Users/jordan/shop', '~/shop'],
      ['/c/Users/jordan/shop', '~/shop'],
      ['/mnt/c/Users/jordan/shop', '~/shop'],
      ['/Users/jordan/shop', '~/shop'],
      ['/home/jordan/shop', '~/shop'],
      ['file:///home/jordan', 'file://~'],
      ['a\\n/home/jordan/shop', 'a\\n~/shop'],
      ['a\\n/c/Users/jordan/shop', 'a\\n~/shop'],
      ['${DIR:-/c/Users/jordan/shop}', '${DIR:-~/shop}'],
      [`C:${'\\'.repeat(8)}Users${'\\'.repeat(8)}jordan`, '~'],
      ['projects/C--Users-jordan-shop/x', 'projects/~-shop/x'],
      ['projects/-home-jordan-shop/x', 'projects/~-shop/x'],
      ['/Users/Shared/tool', '/Users/Shared/tool'],
      // Not home folders: source folders and routes.
      ['app/users/[id]/page.tsx', 'app/users/[id]/page.tsx'],
      ['src/home/hero/index.ts', 'src/home/hero/index.ts'],
      ['GET /users/42/orders', 'GET /users/42/orders'],
      ['~/Users/notes', '~/Users/notes'],
    ];
    for (const [input, want] of cases) expect(clean(input), input).toBe(want);
  });

  it('replaces emails but not things that only look like them', () => {
    expect(clean('Author: Jo <jo.doe+x@mail.example.co.uk>')).toBe('Author: Jo <[email]>');
    for (const s of [
      'git@github.com:a/b.git',
      'logo@2x.png',
      'react@19.3.1',
      '@types/node@24',
      'npm i pkg@latest',
      'a @ b',
    ]) {
      expect(clean(s), s).toBe(s);
    }
  });

  it('removes the user name where it stands alone, unless it is a generic word', () => {
    expect(clean('jordan@box:~$ ls', { username: 'jordan' })).not.toContain('jordan');
    expect(clean('jordanian', { username: 'jordan' })).toBe('jordanian');
    expect(clean('the user logged in', { username: 'user' })).toBe('the user logged in');
  });
});

describe('ordinary text and code stays as it is', () => {
  it.each([
    'const token = await getToken(user);',
    'password: string;',
    'function login(email: string, password: string) {',
    'apiKey: process.env.API_KEY,',
    'token={session.accessToken}',
    'if (!password) throw new Error("password is required");',
    'const maxTokens = 4096;',
    '"tokenType": "bearer"',
    'secretName: my-app-secrets',
    'API_KEY=${API_KEY}',
    'API_KEY=<your key>',
    'password: "********"',
    'commit 3f9a1c7e5b2d80463f9a1c7e5b2d80463f9a1c7e',
    'integrity sha512-' + an(80),
    'id: 6f1c1d52-8f0e-4b6a-9d3e-2b7a5c4e1f00',
    'key={item.id}',
    'keyboard: "qwerty layout"',
    'https://example.com/path?page=2&sort=name',
    'import { tokenize } from "./tokenizer";',
    'for (const [key, value] of entries) {',
    'data-testid="password-field"',
    'primary_key: user_id',
    'Run pnpm test -- --reporter=verbose',
    'localStorage.setItem("token", value);',
    'const FIELDS = ["password", "email address"];',
    'cacheKey: "user-profile-v2"',
    'auth: "required"',
    'password: "Enter your new password"',
    'Bearer tokens are short-lived, see section 4.2',
    'Authorization: Bearer ${token}',
    'SUPABASE_KEY=sb_publishable_' + an(31),
  ])('%s', (line) => {
    expect(clean(line)).toBe(line);
  });
});

describe('redactSession', () => {
  const env = [`DB_HOST=db.internal`, `DB_PASSWORD="${word}"`, `APP_KEY=${hex(40)}`, 'PORT=3000'];

  it('hides every value in a .env file that was read, written or printed', () => {
    const steps = [
      tool({
        category: 'read',
        title: '.env',
        output: { text: env.map((l, i) => `  ${i + 1}\t${l}`).join('\n') },
      }),
      tool({
        title: 'cat .env.local',
        input: { text: 'cat .env.local' },
        output: { text: env.join('\n') },
      }),
      tool({
        category: 'write',
        title: 'api/.env',
        changes: [
          diff(
            '/r/api/.env',
            env.map((l) => '+' + l),
          ),
        ],
      }),
      tool({
        category: 'write',
        title: '.env',
        input: { text: JSON.stringify({ content: env.join('\n') }, null, 2) },
      }),
      tool({ title: 'printenv', input: { text: 'printenv' }, output: { text: env.join('\n') } }),
    ];
    const out = dump(redactSession(session(...steps)).session);
    for (const v of ['db.internal', word, hex(40), '=3000']) expect(out, v).not.toContain(v);
    expect(out).toContain('DB_PASSWORD=');
  });

  it('removes a .env value everywhere it is used, even before it was read', () => {
    const { session: s } = redactSession(
      session(
        { kind: 'message', id: 'm', ts: 1, text: { text: `I will log in with ${word} now` } },
        tool({ title: `psql -c "login ${word}"`, input: { text: `psql -c "login ${word}"` } }),
        tool({ category: 'read', title: '.env', output: { text: env.join('\n') } }),
      ),
    );
    expect(dump(s)).not.toContain(word);
  });

  it('does not remove ordinary .env values from the rest of the session', () => {
    const { session: s } = redactSession(
      session(
        tool({
          title: 'cat .env',
          input: { text: 'cat .env' },
          output: { text: 'NODE_ENV=production\nPORT=3000' },
        }),
        { kind: 'message', id: 'm', ts: 1, text: { text: 'Built for production on 3000' } },
      ),
    );
    expect(s.steps[1]).toMatchObject({ text: { text: 'Built for production on 3000' } });
  });

  it('does not treat all output of a command that mentions .env as secret', () => {
    const output = [
      'src/config.ts: const region = "eu-central-1-cluster-9f";',
      'name: build-2024-production-a1',
    ].join('\n');
    const command = 'grep -rn region . --exclude .env';
    const { session: s, findings } = redactSession(
      session(tool({ title: command, input: { text: command }, output: { text: output } })),
    );
    expect((s.steps[0] as ToolStep).output!.text).toBe(output);
    expect(findings.filter((f) => f.rule === 'env')).toEqual([]);
  });

  it('hides commented-out .env values and grep results from .env files', () => {
    const steps = [
      tool({
        category: 'read',
        title: '.env',
        output: { text: `# OLD_PASSWORD=${word}\ndb_pass=${hex(20)}` },
      }),
      tool({ input: { text: 'grep -n APP .env' }, output: { text: `.env:3:APP_SALT=${hex(24)}` } }),
      tool({ input: { text: `cat > .env <<EOF\nAPP_SALT=${hex(28)}\nEOF` } }),
    ];
    const out = dump(redactSession(session(...steps)).session);
    for (const v of [word, hex(20), hex(24), hex(28)]) expect(out).not.toContain(v);
  });

  it('removes secrets passed in from outside the log', () => {
    const steps = [tool({ output: { text: `value is ${word}!` } })];
    expect(dump(redactSession(session(...steps), { knownSecrets: [word] }).session)).not.toContain(
      word,
    );
  });

  it('removes known values that contain characters with a meaning in patterns', () => {
    const values = ['prod-db.internal+v2/k3y', 'a$b(c)*d?e[f]{g}|h^i\\j', `dot.${hex(16)}.end`];
    const text = values.map((v) => `use ${v} here`).join('\n');
    const steps = [tool({ output: { text } })];
    const out = dump(redactSession(session(...steps), { knownSecrets: values }).session);
    for (const v of values) expect(out).not.toContain(JSON.stringify(v).slice(1, -1));
    expect(out).toContain('use [redacted:known] here');
  });

  it('removes a .env value everywhere else, also when it has dots and dashes', () => {
    const value = `prod-${hex(12)}.db-1.internal`;
    const steps = [
      tool({ input: { text: 'echo $DATABASE_HOST' }, output: { text: `connecting to ${value}` } }),
      tool({ category: 'read', title: '.env', output: { text: `DATABASE_HOST=${value}` } }),
    ];
    expect(dump(redactSession(session(...steps)).session)).not.toContain(value);
  });

  it('covers titles, paths, nested subagents, unknown records and session details', () => {
    const secret = TOKENS['github-classic']!;
    const s = session(
      tool({
        subagent: { agentId: 'a', label: secret, link: 'result', steps: [tool({ title: secret })] },
      }),
      { kind: 'unknown', id: 'u', ts: 1, recordType: secret, preview: { text: secret } },
    );
    s.meta.title = secret;
    s.warnings.notes.push(secret);
    const { session: out, findings } = redactSession(s);
    expect(dump(out)).not.toContain(secret);
    expect(dump(out)).not.toContain('jordan');
    expect(dump(findings)).not.toContain(secret);
    expect(findings.find((f) => f.rule === 'github')).toMatchObject({
      count: 6,
      label: 'GitHub token',
    });
  });

  it('drops a token that was cut in half where long output was clipped', () => {
    const half = TOKENS['github-classic']!.slice(0, 14);
    const steps = [tool({ output: { text: `export X=${half}`, fullLength: 99_999 } })];
    expect(dump(redactSession(session(...steps)).session)).not.toContain(half);
  });

  it('keeps diffs aligned and does not change the original', () => {
    const lines = ['+a', ...privateKey().map((l) => '+' + l), '+b'];
    const s = session(tool({ category: 'edit', changes: [diff('/r/k.ts', lines)] }));
    const before = dump(s);
    const out = redactSession(s).session.steps[0] as ToolStep;
    expect(out.changes[0]!.hunks[0]!.lines).toHaveLength(lines.length);
    expect(out.changes[0]!.hunks[0]!.lines.every((l) => l.startsWith('+'))).toBe(true);
    expect(dump(s)).toBe(before);
  });

  it('finds nothing more on a second run', () => {
    const steps = IN_CONTEXT.map(([, text]) => tool({ output: { text } }));
    const once = redactSession(session(...steps));
    const twice = redactSession(once.session);
    expect(twice.findings).toEqual([]);
    expect(twice.session).toEqual(once.session);
  });

  it('works on a parsed session (fixture)', async () => {
    const file = '../fixtures/claude/-home-dev-acme-api/11111111-2222-3333-4444-555555555555.jsonl';
    const s = await loadSession({
      agent: 'claude-code',
      file: path.join(import.meta.dirname, file),
    });
    const { session: out } = redactSession(s);
    expect(dump(out)).not.toContain('/home/dev');
    expect(out.steps).toHaveLength(s.steps.length);
  });
});

describe('rule hints in one pass', () => {
  const HINTS = [...new Set(RULES.flatMap((r) => r.hints))];
  const naive = (lower: string) => new Set(HINTS.filter((h) => lower.includes(h)));
  const same = (text: string) =>
    expect([...hintsIn(text)].sort(), text).toEqual([...naive(text)].sort());

  it('finds every hint alone', () => {
    for (const h of HINTS) {
      expect(hintsIn(`x ${h} y`).has(h), h).toBe(true);
      same(`x ${h} y`);
      same(h);
    }
    same('');
    same('nothing to see here');
  });

  it('finds hints that touch, overlap or sit inside each other', () => {
    same(HINTS.join(''));
    same([...HINTS].reverse().join(''));
    // A hint that starts inside another one and ends after it.
    for (const a of HINTS) for (const b of HINTS) if (a.length > 2) same(a.slice(0, -1) + b);
  });

  it('agrees with asking each hint on mixed text', () => {
    // Pieces of hints and filler, from a fixed seed so a failure can be replayed.
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let i = 0; i < 3000; i++) {
      let text = '';
      const parts = 1 + rand(8);
      for (let p = 0; p < parts; p++) {
        const h = HINTS[rand(HINTS.length)]!;
        const from = rand(2) ? 0 : rand(h.length);
        text +=
          h.slice(from, from + 1 + rand(h.length)) + ' -_:@~.'.charAt(rand(7)).repeat(rand(2));
      }
      same(text);
    }
  });
});
