/**
 * What counts as a secret. Token prefixes follow the gitleaks rule set
 * (https://github.com/gitleaks/gitleaks, MIT), with looser lengths: here a false
 * alarm hides a word, a miss leaks a key.
 *
 * No pattern may match a line break, so diffs keep their line structure.
 */
export interface Rule {
  id: string;
  label: string;
  /** Skip the rule unless the lower-cased text contains one of these. */
  hints: string[];
  /** Global. Group `s` is the secret; without it, the whole match is. */
  re: RegExp;
  /** Extra check on the secret, given the whole match. */
  accept?: (secret: string, match: RegExpExecArray) => boolean;
}

/**
 * Where a token may start: not in the middle of a word. But the letter before it
 * can also end an escaped line break (\\n), a colour code (\\x1b[32m) or a
 * URL-encoded character (%3D), and then it does start here.
 */
const START = String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrt])|(?<=\[[\d;]{1,8}m)|(?<=%[0-9A-Fa-f]{2}))`;

const token = (id: string, label: string, hints: string[], source: string, flags = 'g'): Rule => ({
  id,
  label,
  hints,
  re: new RegExp(`${START}(?:${source})`, flags),
});

/** Keys and tokens that are recognizable on their own. */
const TOKENS: Rule[] = [
  token('anthropic', 'Anthropic key', ['sk-ant-'], 'sk-ant-[\\w-]{16,}'),
  token('openai', 'OpenAI-style key', ['sk-'], 'sk-[A-Za-z0-9][\\w-]{18,}'),
  token(
    'aws-id',
    'AWS access key ID',
    ['akia', 'asia', 'abia', 'acca', 'a3t'],
    '(?:A3T[A-Z0-9]|AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}',
  ),
  token(
    'github',
    'GitHub token',
    ['ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_', 'github_pat_'],
    '(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\\w{20,})',
  ),
  token(
    'gitlab',
    'GitLab token',
    ['gl'],
    'gl(?:pat|rt|cbt|dt|ptt|ft|soat|imt|agent|oas)-[\\w.-]{16,}',
  ),
  token('slack', 'Slack token', ['xox', 'xapp-'], '(?:xox[abeoprs]|xapp)-[\\w-]{10,}'),
  token(
    'slack-webhook',
    'Slack webhook',
    ['hooks.slack.com'],
    'hooks\\.slack\\.com/(?:services|workflows|triggers)/[\\w/+-]{16,}',
  ),
  token(
    'discord-webhook',
    'Discord webhook',
    ['api/webhooks/'],
    'discord(?:app)?\\.com/api/webhooks/\\d+/[\\w-]{20,}',
  ),
  token(
    'stripe',
    'Stripe key',
    ['sk_', 'rk_', 'whsec_'],
    '(?:(?:sk|rk)_(?:test|live|prod)_|whsec_)[A-Za-z0-9+/=]{10,}',
  ),
  token(
    'google',
    'Google key',
    ['aiza', 'ya29.', 'gocspx-', '1//0'],
    '(?:AIza[\\w-]{30,}|ya29\\.[\\w-]{20,}|GOCSPX-[\\w-]{20,}|1//0[\\w-]{20,})',
  ),
  token('telegram', 'Telegram bot token', [':aa'], '\\d{6,12}:AA[\\w-]{30,}'),
  token('npm', 'npm token', ['npm_'], 'npm_[A-Za-z0-9]{30,}'),
  token('pypi', 'PyPI token', ['pypi-'], 'pypi-[\\w-]{50,}'),
  token('docker', 'Docker token', ['dckr_'], 'dckr_(?:pat|oat)_[\\w-]{20,}'),
  token(
    'huggingface',
    'Hugging Face token',
    ['hf_', 'api_org_'],
    '(?:hf_|api_org_)[A-Za-z0-9]{30,}',
  ),
  token(
    'ai-provider',
    'AI provider key',
    ['gsk_', 'xai-', 'r8_', 'pplx-', 'tvly-', 'csk-', 'fw_'],
    '(?:gsk_|xai-|r8_|pplx-|tvly-|csk-|fw_)[\\w-]{20,}',
  ),
  token('sendgrid', 'SendGrid key', ['sg.'], 'SG\\.[\\w-]{16,}\\.[\\w-]{16,}'),
  token('mailgun', 'Mailgun key', ['key-'], 'key-[0-9a-f]{32}'),
  token('twilio', 'Twilio key', ['sk'], 'SK[0-9a-f]{32}'),
  token('digitalocean', 'DigitalOcean token', ['_v1_'], 'do[opr]_v1_[0-9a-f]{40,}'),
  token('doppler', 'Doppler token', ['dp.'], 'dp\\.(?:pt|st|ct|sa|scim|audit)\\.[\\w.-]{20,}'),
  token(
    'supabase',
    'Supabase key',
    ['sb_secret_', 'sbp_'],
    '(?:sb_secret_[\\w-]{20,}|sbp_[0-9a-f]{30,})',
  ),
  token('vercel', 'Vercel Blob token', ['vercel_blob_rw_'], 'vercel_blob_rw_\\w{20,}'),
  token('linear', 'Linear key', ['lin_'], 'lin_(?:api|oauth)_[A-Za-z0-9]{30,}'),
  token(
    'notion',
    'Notion token',
    ['ntn_', 'secret_'],
    '(?:ntn_[A-Za-z0-9]{40,}|secret_[A-Za-z0-9]{43})',
  ),
  token('sentry', 'Sentry token', ['sntry'], 'sntry[su]_[\\w+/=-]{30,}'),
  token('shopify', 'Shopify token', ['shp'], 'shp(?:at|ss|ca|pa)_[0-9a-fA-F]{32}'),
  token('figma', 'Figma token', ['figd_'], 'figd_[\\w-]{30,}'),
  token('planetscale', 'PlanetScale token', ['pscale_'], 'pscale_(?:tkn|oauth|pw)_[\\w=.-]{30,}'),
  token('postman', 'Postman key', ['pmak-'], 'PMAK-[0-9a-f]{24}-[0-9a-f]{34}', 'gi'),
  token('airtable', 'Airtable token', ['pat'], 'pat[A-Za-z0-9]{14}\\.[0-9a-f]{64}'),
  token('atlassian', 'Atlassian token', ['atatt', 'atctt'], 'AT[AC]TT3[\\w=-]{40,}'),
  token('databricks', 'Databricks token', ['dapi'], 'dapi[0-9a-f]{32}(?:-\\d)?'),
  token('cloudflare', 'Cloudflare origin key', ['v1.0-'], 'v1\\.0-[0-9a-f]{24}-[0-9a-f]{100,}'),
  token(
    'fly',
    'Fly.io token',
    ['fo1_', 'fm1', 'fm2_'],
    '(?:fo1_[\\w-]{40,}|fm(?:1[ar]|2)_[A-Za-z0-9+/=]{60,})',
  ),
  token('heroku', 'Heroku key', ['hrku-'], 'HRKU-[\\w-]{50,}'),
  token('age', 'age secret key', ['age-secret-key-'], 'AGE-SECRET-KEY-1[A-Z0-9]{50,}', 'gi'),
  {
    id: 'azure',
    label: 'Azure secret',
    hints: ['q~', 'accountkey='],
    re: new RegExp(
      `${START}(?:(?<s>[\\w.~-]{3}\\dQ~[\\w.~-]{30,36})|AccountKey=(?<t>[A-Za-z0-9+/]{40,}={0,2}))`,
      'g',
    ),
  },
  token('jwt', 'JWT', ['ey'], 'ey[A-Za-z0-9_-]{10,}\\.ey[A-Za-z0-9_-]{10,}(?:\\.[\\w-]*)?'),
];

export function entropy(s: string): number {
  const counts = new Map<string, number>();
  for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) bits -= (n / s.length) * Math.log2(n / s.length);
  return bits;
}

/** Names that announce a secret: DB_PASSWORD, apiKey, client-secret, ... */
export const SECRET_NAME =
  /pass(?:word|wd|phrase)|(?:^|[_-])p(?:wd|ass)(?:$|[_-])|secret|token|api[_-]?key|(?:access|private|client|encryption|signing|auth|service|master|admin|account)[_-]?key|credential/i;
/** Names that only sometimes hold a secret, so the value itself has to look random. */
const MAYBE_NAME = /key$|^(?:x-)?auth(?:entication|orization)?$/i;
const PASSWORD_NAME = /pass(?:word|wd|phrase)|pwd/i;

const PLACEHOLDER =
  /^(?:[x*.•_-]+|<.*>|\$?\{.*\}?|\$\w+|%\w+%|your[-_ ].*|.*\[redacted.*|\[email\]|example|placeholder|changeme)$/i;
const NOT_A_VALUE =
  /^(?:string|number|boolean|unknown|any|never|void|object|null|nil|none|undefined|true|false|required|optional|str|bytes|text|varchar.*|function|async|await|new|self|this)$/i;
/** Code rather than a literal: a.b.c, process.env.X, call(, ./path */
const CODE =
  /^[A-Za-z_$][\w$]*(?:(?:\?\.|\.|::)[A-Za-z_$][\w$]*)+$|^[A-Za-z_$][\w$.]*[([]|^\.{0,2}\//;

/** Is this the value of a secret, given the name it is assigned to? */
export function looksSecret(name: string, value: string, quoted: boolean): boolean {
  if (PLACEHOLDER.test(value) || NOT_A_VALUE.test(value) || CODE.test(value)) return false;
  if (!SECRET_NAME.test(name)) {
    const random = /^[\w+/=-]{16,}$/.test(value) && entropy(value) >= 3.5;
    const digits = (value.match(/\d/g) ?? []).length;
    const published = /^(?:sb_publishable_|pk_)/.test(value); // Public by design.
    return random && digits >= 3 && /[A-Za-z]/.test(value) && !published;
  }
  // password: "Enter your password" is interface text; a passphrase may have spaces.
  if (/\s/.test(value) && !/passphrase/i.test(name)) return false;
  if (PASSWORD_NAME.test(name)) return quoted || /[^A-Za-z_]/.test(value) || /^[a-z]+$/.test(value);
  // tokenType: "bearer", secretName: "my-app-secrets", maxTokens: 4096
  if (/^\d+(?:\.\d+)?$/.test(value) || /^[A-Za-z]+(?:[-_ ][A-Za-z]+)*$/.test(value)) {
    return entropy(value) >= 3.8 && value.length >= 20;
  }
  return value.length >= 8 && entropy(value) >= 2.5;
}

const NAME = `[\\w.-]*(?:pass(?:word|wd|phrase)|pwd|secret|token|key|credential|auth(?:entication|orization)?)[\\w-]*`;
const named = (name: string) => SECRET_NAME.test(name) || MAYBE_NAME.test(name);

const NAME_HINTS = ['pass', 'pwd', 'secret', 'token', 'key', 'credential', 'auth'];

/** Secrets recognizable by what is written around them. */
const CONTEXT: Rule[] = [
  {
    id: 'url-password',
    label: 'Password in a URL',
    hints: ['://'],
    re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@"'`]*:(?<s>[^\s@"'`/]{1,})@/gi,
    accept: (s) => !PLACEHOLDER.test(s),
  },
  {
    id: 'auth-header',
    label: 'Authorization header',
    hints: ['authorization', 'bearer ', 'basic ', 'cookie:'],
    re: new RegExp(
      START +
        String.raw`(?:(?:authorization\\*["']?[ \t]*[:=][ \t]*\\*["'\x60]?(?:bearer|basic|token|digest)?[ \t]*|bearer[ \t]+)(?<s>[^\s"'\x60,;\\(){}<>]{8,})|(?:set-)?cookie:[ \t]*(?<t>[^\s"'\x60,\\][^"'\x60,\\\n]{7,}))`,
      'gi',
    ),
    accept: (s) => !PLACEHOLDER.test(s) && !CODE.test(s) && /[\d_=-]/.test(s) && !/^\$/.test(s),
  },
  {
    id: 'url-param',
    label: 'Secret in a URL',
    hints: ['token=', 'key=', 'secret=', 'sig=', 'signature=', 'code=', 'credential='],
    re: /[?&](?:[\w-]*(?:token|key|secret|signature|credential)|sig|code)=(?<s>[^&\s"'`\\#]{8,})/gi,
    accept: (s) => looksSecret('token', s, false),
  },
  {
    id: 'cli-secret',
    label: 'Secret in a command',
    hints: ['--', '-u '],
    re: new RegExp(
      // A flag, or the password in curl -u name:password.
      String.raw`(?:(?<=[\s"'\x60])--?(?<name>[\w-]*(?:password|passwd|token|secret|api-?key|private-key))[= ][ \t]*|` +
        START +
        String.raw`curl\b[^\n]*?[ \t](?:-u|--user)[ \t]+\\*["']?[^\s:"']+:)\\*["']?(?<s>[^\s"'\x60\\]{4,})`,
      'gi',
    ),
    accept: (s) => !PLACEHOLDER.test(s) && !/^[-$]/.test(s) && !CODE.test(s),
  },
  {
    id: 'assignment',
    label: 'Password, key or token',
    hints: NAME_HINTS,
    re: new RegExp(
      `(?<![\\w-])(?<name>${NAME})(?:\\\\*["'\`\\]])*[ \\t]*(?:=>|:=|[:=])[ \\t]*` +
        `(?:(?<q>\\\\*["'\`])(?<s>(?:(?!\\k<q>)[^\\n]){4,400})\\k<q>|(?<t>[^\\s"'\`,;(){}<>\\\\]{6,}))`,
      'gi',
    ),
    accept: (s, m) =>
      named(m.groups!.name!) && looksSecret(m.groups!.name!, s, m.groups!.q !== undefined),
  },
  {
    // headers.set("x-api-key", "..."), ["password", "..."]
    id: 'pair',
    label: 'Password, key or token',
    hints: NAME_HINTS,
    re: new RegExp(
      `(?<a>\\\\*["'\`])(?<name>${NAME})\\k<a>[ \\t]*,[ \\t]*(?<q>\\\\*["'\`])(?<s>(?:(?!\\k<q>)[^\\n]){6,400})\\k<q>`,
      'gi',
    ),
    accept: (s, m) =>
      named(m.groups!.name!) &&
      !/^[a-z]+(?:[ _-][a-z]+)*$/i.test(s) && // A list of field names.
      looksSecret(m.groups!.name!, s, true),
  },
];

const PRIVATE: Rule[] = [
  {
    id: 'email',
    label: 'Email address',
    hints: ['@'],
    re: /(?<![\w.+/:-])[A-Za-z0-9][\w.+-]*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,24}(?![\w@-]|:[\w/~])/g,
    // Files and packages that look like addresses: logo@2x.png, pkg@latest.tgz
    accept: (s) => !/@\dx\.|\.(?:png|jpe?g|gif|svg|webp|tgz|js|mjs|ts|css)$/i.test(s),
  },
];

/** In order: specific first, so a finding gets the most useful name. */
export const RULES: readonly Rule[] = [...TOKENS, ...CONTEXT, ...PRIVATE];

export const LABELS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(RULES.map((r) => [r.id, r.label])),
  'private-key': 'Private key',
  env: 'Value from a .env file',
  known: 'Secret seen elsewhere',
  home: 'Home folder path',
  username: 'Your username',
  cut: 'Cut-off end of long text',
};

// Which hints a text holds, in one pass. Asking each rule's hints with `includes`
// scanned a long text up to once per hint (96 of them).
const HINTS = [...new Set(RULES.flatMap((r) => r.hints))].sort((a, b) => b.length - a.length);
/** One or two characters, like "@": found almost everywhere, so cheaper to ask directly. */
const SHORT_HINTS = HINTS.filter((h) => h.length <= 2);
const LONG_HINTS = HINTS.filter((h) => h.length > 2);
/** Longest first, so a match at a position is the longest hint that starts there. */
const LONG_HINT_RE = new RegExp(
  LONG_HINTS.map((h) => h.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')).join('|'),
  'g',
);
/** Every hint inside a long hint, itself included: finding one finds them all. */
const HINTS_INSIDE = new Map(LONG_HINTS.map((h) => [h, HINTS.filter((o) => h.includes(o))]));

/** The rule hints that occur in `lower`, which must be lower-cased already. */
export function hintsIn(lower: string): Set<string> {
  const found = new Set<string>();
  for (const h of SHORT_HINTS) if (lower.includes(h)) found.add(h);
  LONG_HINT_RE.lastIndex = 0;
  for (let m = LONG_HINT_RE.exec(lower); m; m = LONG_HINT_RE.exec(lower)) {
    if (!found.has(m[0])) for (const h of HINTS_INSIDE.get(m[0])!) found.add(h);
    // Go on from the next character, not the end of the match: another hint can
    // start inside this one and end after it.
    LONG_HINT_RE.lastIndex = m.index + 1;
  }
  return found;
}
