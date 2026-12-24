import type { Clipped, Session, Step } from '../model.js';
import { entropy, hintsIn, LABELS, looksSecret, RULES, SECRET_NAME, type Rule } from './rules.js';

/**
 * Removes secrets and personal data from a session before it is shared.
 *
 * Two passes: the first collects secret values (from .env content, for example),
 * the second removes them everywhere, so a password read from .env is also gone
 * from the command that used it. Every string in the session is processed, also
 * in fields added later.
 */

export interface RedactOptions {
  /** Secret values known from outside the log, e.g. from the project's .env files. */
  knownSecrets?: string[];
  /** The local user name, removed where it stands alone. Generic names are ignored. */
  username?: string;
}

export interface Finding {
  rule: string;
  label: string;
  /** First characters and length, e.g. "ghp_… (40 characters)". Never the secret. */
  masked: string;
  count: number;
  /** Step where it was first found, or null for session details. */
  stepId: string | null;
}

export interface Redaction {
  session: Session;
  findings: Finding[];
}

/** RegExp.escape needs Node 24; the package supports Node 22. */
const escapeRe = (s: string) => s.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');

const marker = (rule: string) => (rule === 'email' ? '[email]' : `[redacted:${rule}]`);

const GENERIC_USERS = new Set(
  'user users admin administrator root dev developer home me test guest default public shared runner ubuntu debian node app vscode codespace'.split(
    ' ',
  ),
);

/**
 * Home folders, as written by any OS and tool: C:\Users\me, C:\\Users\\me (JSON),
 * /c/Users/me, /mnt/c/Users/me, /Users/me, /home/me, and the dashed folder names
 * Claude Code makes from them (C--Users-me-project, -home-me-project).
 */
const PERSON = String.raw`(?!(?:Shared|Public)\b)[^\\/\s"'<>|:*?,;()[\]{}$\x60]+`;
const SLASH = String.raw`[\\/]{1,16}`; // Every layer of JSON doubles the backslashes.
const HOME = new RegExp(
  // A drive in front makes it certain, whatever comes before.
  String.raw`(?:[A-Za-z]:|(?:/mnt)?/[a-z](?=/))${SLASH}[Uu]sers${SLASH}${PERSON}` +
    // Otherwise it must not be the middle of a path: src/home/hero, /users/42.
    String.raw`|(?:(?<![\w.~)\]}-])|(?<=\\[nrt])|(?<=:-))/(?:Users|home)/${PERSON}`,
  'g',
);
const HOME_DASHED = /(?:(?<![\w])[A-Za-z]-|(?<![\w-]))-(?:Users|home)-[A-Za-z0-9]+(?=-|\b)/g;

/** A line's lead-in: diff sign, or line number from a file read. */
const LEAD = String.raw`[ \t]*[ +-]?[ \t]*(?:\d+[ \t]*[\t→|:][ \t]*)?`;
/** What comes before a variable: a lead-in, a comment sign, an opening quote, or grep's "path/.env:3:". */
const ENV_HEAD = `(?<head>${LEAD}(?:#+[ \\t]*)?|.*["'\`]|[^\\s=]*\\.env[^\\s=]*:(?:\\d+:)?)`;
const envLine = (name: string) =>
  new RegExp(
    `^${ENV_HEAD}(?<name>(?:export[ \\t]+|\\$env:)?${name})(?<sep>[ \\t]*=[ \\t]*)(?<value>\\S.*)$`,
  );
/**
 * In a .env file every NAME=value counts. In command output only lines that
 * look like real variables do, or ordinary output would be blanked out.
 */
type EnvMode = 'file' | 'output' | null;
const ENV_LINE = { file: envLine('[A-Za-z_][\\w.]*'), output: envLine('[A-Z][A-Z0-9_]*') };
const ENV_FILE = /(?:^|[\\/])\.env(?:rc|\.[\w.-]+)?$/;
const ENV_COMMAND =
  /(?:^|[\s/\\"'`=:(])\.env(?:rc|\.[\w.-]+)?(?=$|[\s"'`;|&),:])|(?:^|[;&|(]\s*)(?:printenv|env|set|export -p)\s*(?:$|[;|&)])|\b(?:gci|ls|dir|get-childitem)\s+env:|\b(?:vercel|netlify|heroku|fly|doppler|railway)\b.*\b(?:env|config|secrets?)\b/i;

const KEY_BEGIN = /-----BEGIN[ A-Z0-9_-]*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_END = /-----END[ A-Z0-9_-]*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_BODY = new RegExp(`^(?<lead>${LEAD})(?<body>[A-Za-z0-9+/=]+|[\\w-]+: .*|)\\s*$`);

function mask(secret: string): string {
  const s = secret.replace(/\s+/g, ' ');
  return `${s.slice(0, Math.min(4, Math.floor(s.length / 4)))}… (${secret.length} characters)`;
}

/** Values worth removing wherever they appear: not "true", "3000" or "production". */
function worthTracking(name: string, value: string): boolean {
  if (value.length < 8 || /^[\d.,:-]+$/.test(value) || /^(?:https?:\/\/)?localhost\b/.test(value)) {
    return false;
  }
  return SECRET_NAME.test(name)
    ? looksSecret(name, value, true)
    : value.length >= 16 && /\d/.test(value) && /[A-Za-z]/.test(value) && entropy(value) >= 3.5;
}

const unquote = (v: string) => v.trim().replace(/^\\?["'`]|\\?["'`],?$/g, '');

export class Redactor {
  private readonly found = new Map<string, Finding>();
  private readonly known = new Set<string>();
  private knownRe: RegExp | null = null;
  private readonly userRe: RegExp | null;
  private stepId: string | null = null;
  private counting = true;

  constructor(opts: RedactOptions = {}) {
    for (const s of opts.knownSecrets ?? []) if (s.length >= 8) this.known.add(s);
    this.compileKnown();
    const user = opts.username ?? '';
    const usable = user.length >= 3 && !GENERIC_USERS.has(user.toLowerCase());
    this.userRe = usable
      ? new RegExp(`(?<![A-Za-z0-9])${escapeRe(user)}(?![A-Za-z0-9])`, 'gi')
      : null;
  }

  get findings(): Finding[] {
    return [...this.found.values()].sort((a, b) => b.count - a.count);
  }

  private compileKnown(): void {
    // Longest first, so a secret that contains another is removed whole.
    const list = [...this.known].sort((a, b) => b.length - a.length);
    this.knownRe = list.length ? new RegExp(list.map((s) => escapeRe(s)).join('|'), 'g') : null;
  }

  private hit(rule: string, secret: string): string {
    if (this.counting) {
      const shown = rule === 'home' || rule === 'username' ? secret : mask(secret);
      const key = `${rule}\n${secret}`;
      const f = this.found.get(key);
      if (f) f.count++;
      else {
        const label = LABELS[rule] ?? rule;
        this.found.set(key, { rule, label, masked: shown, count: 1, stepId: this.stepId });
      }
    }
    return rule === 'home' ? '~' : marker(rule);
  }

  /** Remove secrets from one text. Never changes the number of lines. */
  text(input: string, env: EnvMode = null): string {
    if (!this.counting) {
      if (env) this.envValues(input, env);
      return input;
    }
    let out = input;
    if (out.includes('PRIVATE KEY')) out = this.privateKeys(out);
    if (env) out = this.envValues(out, env);
    if (this.knownRe) out = out.replace(this.knownRe, (s) => this.hit('known', s));
    const lower = out.toLowerCase();
    const hints = hintsIn(lower);
    for (const rule of RULES) {
      if (!rule.hints.some((h) => hints.has(h))) continue;
      out = this.apply(rule, out);
    }
    if (lower.includes('users') || lower.includes('home')) {
      out = out
        .replace(HOME, (p) => this.hit('home', p))
        .replace(HOME_DASHED, (p) => this.hit('home', p));
    }
    if (this.userRe) out = out.replace(this.userRe, (u) => this.hit('username', u));
    return out;
  }

  private apply(rule: Rule, text: string): string {
    const { re } = rule;
    let out = '';
    let copied = 0;
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const secret = m.groups?.s ?? m.groups?.t ?? m[0];
      if (secret.startsWith('[redacted:') || (rule.accept && !rule.accept(secret, m))) {
        // Go on right after the name, not after the whole match: in
        // `key: '', apiKey: 'x'` the rejected match contains the real one.
        re.lastIndex = m.index + Math.max(1, m.groups?.name?.length ?? 1);
        continue;
      }
      const at = m.index + m[0].lastIndexOf(secret);
      out += text.slice(copied, at) + this.hit(rule.id, secret);
      copied = at + secret.length;
      re.lastIndex = Math.max(copied, m.index + m[0].length);
    }
    return copied === 0 ? text : out + text.slice(copied);
  }

  /** Line by line, so it works in diffs, file reads and keys that were cut off. */
  private privateKeys(text: string): string {
    let inside = false;
    return text
      .split('\n')
      .map((line) => {
        if (inside) {
          const end = KEY_END.exec(line);
          const body = KEY_BODY.exec(line);
          if (!end && body) return body.groups!.lead! + (body.groups!.body ? '[redacted]' : '');
          inside = false;
          if (!end) return this.privateKeyLine(line);
          const lead = line.slice(0, end.index).match(new RegExp(`^${LEAD}`))![0];
          return lead + '[redacted]' + line.slice(end.index + end[0].length);
        }
        const out = this.privateKeyLine(line);
        inside = KEY_BEGIN.test(line) && !KEY_END.test(line);
        return out;
      })
      .join('\n');
  }

  private privateKeyLine(line: string): string {
    const begin = KEY_BEGIN.exec(line);
    if (!begin) return line;
    const rest = line.slice(begin.index);
    const end = KEY_END.exec(rest);
    const key = end ? rest.slice(0, end.index + end[0].length) : rest;
    // A pattern or a mention of the marker, with no key material after it.
    if (end ? key.length < 100 : /^-----BEGIN[^\n]*-----[^A-Za-z0-9\\]+\S/.test(key)) return line;
    const tail = this.privateKeyLine(rest.slice(key.length));
    return line.slice(0, begin.index) + this.hit('private-key', key) + tail;
  }

  /** Replace every value in .env content, also when its line breaks are escaped. */
  private envValues(text: string, mode: 'file' | 'output'): string {
    return text
      .split(/(\\r\\n|\\n|\n)/)
      .map((part, i) => {
        if (i % 2 === 1) return part;
        const m = ENV_LINE[mode].exec(part);
        if (!m) return part;
        const { head, name, sep, value } = m.groups as Record<string, string>;
        const secret = unquote(value!);
        if (!secret || secret.startsWith('[redacted')) return part;
        if (worthTracking(name!, secret)) this.known.add(secret);
        return head! + name! + sep! + this.hit('env', secret);
      })
      .join('');
  }

  private clipped(c: Clipped, env: EnvMode): Clipped {
    if (c.fullLength === undefined) return { text: this.text(c.text, env) };
    // The text was cut here: half a token would not match any rule, so drop it.
    const text = c.text.replace(/[^\s"'`]{6,}$/, (s) => this.hit('cut', s));
    return { text: this.text(text, env), fullLength: c.fullLength };
  }

  private value(v: unknown, env: EnvMode): unknown {
    if (typeof v === 'string') return this.text(v, env);
    if (Array.isArray(v)) {
      // Diff lines belong together: a key or a quoted value can span several.
      if (v.length && v.every((x) => typeof x === 'string')) {
        return this.text(v.join('\n'), env).split('\n');
      }
      return v.map((x) => this.value(x, env));
    }
    if (v === null || typeof v !== 'object') return v;
    const o = v as Record<string, unknown>;
    if (
      typeof o.text === 'string' &&
      Object.keys(o).every((k) => k === 'text' || k === 'fullLength')
    ) {
      return this.clipped(o as unknown as Clipped, env);
    }
    return Object.fromEntries(
      Object.entries(o).map(([k, x]) => [this.text(k), this.value(x, env)]),
    );
  }

  private step(step: Step): Step {
    this.stepId = step.id;
    if (step.kind !== 'tool') return this.value(step, null) as Step;
    const paths = [step.title, ...step.changes.map((c) => c.path), ...(step.readPaths ?? [])];
    const isFile = step.category !== 'bash' && paths.some((p) => ENV_FILE.test(p));
    const touches = step.category === 'bash' && ENV_COMMAND.test(step.input.text);
    const env: EnvMode = isFile ? 'file' : touches ? 'output' : null;
    const { subagent, title, ...rest } = step;
    const out = this.value(rest, env) as Step & { kind: 'tool' };
    out.title = this.text(title);
    if (subagent) {
      const { steps, ...run } = subagent;
      out.subagent = {
        ...(this.value(run, null) as typeof run),
        steps: steps.map((s) => this.step(s)),
      };
    }
    return out;
  }

  session(session: Session): Redaction {
    const all = (): Session => {
      const steps = session.steps.map((s) => this.step(s));
      this.stepId = null;
      const meta = this.value(session.meta, null) as Session['meta'];
      const warnings = this.value(session.warnings, null) as Session['warnings'];
      return { meta, steps, warnings };
    };
    // First pass: only to learn which values to look for.
    const before = this.known.size;
    this.counting = false;
    const draft = all();
    this.counting = true;
    if (this.known.size === before && session.steps.length === 0)
      return { session: draft, findings: [] };
    this.compileKnown();
    return { session: all(), findings: this.findings };
  }
}

/** A copy of the session without secrets, and what was removed. */
export function redactSession(session: Session, opts: RedactOptions = {}): Redaction {
  return new Redactor(opts).session(session);
}
