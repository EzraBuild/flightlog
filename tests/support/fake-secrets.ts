/**
 * Fake secrets for the redaction tests. Built at run time from parts, so no
 * string in this repository looks like a real key to a secret scanner.
 */
const ALNUM = 'aB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW0xYzCqTiMoR';
const HEX = '3f9a1c7e5b2d8046';
const fill = (n: number, from: string, shift = 0) =>
  Array.from({ length: n }, (_, i) => from[(i * 7 + shift + (i >> 3)) % from.length]).join('');
const an = (n: number, shift = 0) => fill(n, ALNUM, shift);
const hex = (n: number, shift = 0) => fill(n, HEX, shift);
const up = (n: number) => fill(n, 'ABCDEFGHJKLMNPQRSTUVWXYZ234567');
const j = (...parts: string[]) => parts.join('');

/** Recognizable by their own shape, wherever they appear. */
export const TOKENS: Record<string, string> = {
  anthropic: j('sk-', 'ant-', 'api03-', an(90), 'AA'),
  'anthropic-admin': j('sk-', 'ant-', 'admin01-', an(90)),
  'openai-project': j('sk-', 'proj-', an(74), 'T3Blbk', 'FJ', an(74, 3)),
  'openai-legacy': j('sk-', an(48)),
  openrouter: j('sk-', 'or-', 'v1-', hex(64)),
  'aws-id': j('AK', 'IA', up(16)),
  'aws-session-id': j('AS', 'IA', up(16)),
  'github-classic': j('gh', 'p_', an(36)),
  'github-oauth': j('gh', 'o_', an(36, 5)),
  'github-fine': j('github', '_pat_', an(22), '_', an(59)),
  gitlab: j('gl', 'pat-', an(20)),
  'slack-bot': j('xo', 'xb-', '123456789012-1234567890123-', an(24)),
  'slack-app': j('xa', 'pp-', '1-A0123456789-1234567890123-', hex(64)),
  'slack-webhook': j('hooks.', 'slack.com/services/', 'T0', up(8), '/B0', up(8), '/', an(24)),
  'discord-webhook': j('discord.com', '/api/webhooks/', '123456789012345678/', an(68)),
  'stripe-live': j('sk', '_live_', an(24)),
  'stripe-restricted': j('rk', '_test_', an(24)),
  'stripe-webhook': j('wh', 'sec_', an(32)),
  'google-api': j('AI', 'za', an(35)),
  'google-oauth': j('ya', '29.', an(60)),
  'google-client': j('GOC', 'SPX-', an(28)),
  telegram: j('1234567890', ':AA', an(33)),
  npm: j('np', 'm_', an(36)),
  pypi: j('py', 'pi-AgEIcHlwaS5vcmc', an(80)),
  docker: j('dc', 'kr_pat_', an(27)),
  huggingface: j('h', 'f_', an(34)),
  groq: j('gs', 'k_', an(52)),
  sendgrid: j('S', 'G.', an(22), '.', an(43)),
  mailgun: j('ke', 'y-', hex(32)),
  twilio: j('S', 'K', hex(32)),
  digitalocean: j('do', 'p_v1_', hex(64)),
  doppler: j('d', 'p.pt.', an(43)),
  supabase: j('sb', '_secret_', an(31)),
  'vercel-blob': j('vercel', '_blob_rw_', an(16), '_', an(30)),
  linear: j('lin', '_api_', an(40)),
  notion: j('nt', 'n_', '12345678901', an(35)),
  sentry: j('sntr', 'yu_', hex(64)),
  shopify: j('shp', 'at_', hex(32)),
  figma: j('fi', 'gd_', an(40)),
  planetscale: j('pscale', '_tkn_', an(43)),
  airtable: j('p', 'at', an(14), '.', hex(64)),
  atlassian: j('ATA', 'TT3', an(180)),
  databricks: j('da', 'pi', hex(32)),
  azure: j('abc', '1', 'Q~', an(34)),
  postman: j('PM', 'AK-', hex(24), '-', hex(34)),
  cloudflare: j('v1', '.0-', hex(24), '-', hex(146)),
  fly: j('fo', '1_', an(43)),
  heroku: j('HR', 'KU-AA', an(58)),
  age: j('AGE-SECRET', '-KEY-1', up(58)),
  jwt: j('ey', an(30), '.ey', an(60), '.', an(43)),
};

/** Only recognizable by what is around them. `S` marks the secret. */
const word = 'Tr0ub4dor&3x';
const aws = j(an(20), '/', an(18, 4), '+');
export const IN_CONTEXT: [name: string, text: string, secret: string][] = [
  ['postgres url', `postgres://app:${word}@db.internal:5432/app`, word],
  ['redis url without a user', `redis://:${word}@cache:6379`, word],
  ['git url', `git clone https://x-access-token:${an(30)}@github.com/a/b`, an(30)],
  ['bearer header', `curl -H "Authorization: Bearer ${an(32)}" https://x.dev`, an(32)],
  ['basic header', `Authorization: Basic ${an(28)}==`, an(28)],
  ['custom header', `-H 'x-api-key: ${an(32)}'`, an(32)],
  ['cookie', `Cookie: session=${an(40)}; theme=dark`, an(40)],
  ['aws secret', `aws_secret_access_key = ${aws}`, aws],
  ['js constant', `const apiKey = "${an(24)}";`, an(24)],
  ['json', `{ "clientSecret": "${an(24)}" }`, an(24)],
  ['yaml', `  db_password: ${word}`, word],
  ['python', `DB_PASSWORD='${word}'`, word],
  ['simple password', `password: "hunter2"`, 'hunter2'],
  ['password with spaces', `passphrase = "correct horse battery"`, 'correct horse battery'],
  ['powershell', `$env:STRIPE_TOKEN = "${an(24)}"`, an(24)],
  ['export', `export SESSION_SECRET=${hex(32)}`, hex(32)],
  ['cli flag', `deploy --token ${an(24)} --prod`, an(24)],
  ['cli flag with =', `mysql --password=${word} shop`, word],
  ['curl user', `curl -s -u admin:${word} https://x.dev`, word],
  ['signed url', `https://s3.dev/f?X-Amz-Signature=${hex(64)}&x=1`, hex(64)],
  ['query token', `GET /cb?state=1&access_token=${an(30)}`, an(30)],
  ['ruby hash', `:api_key => '${an(24)}'`, an(24)],
  ['go', `secretKey := "${an(24)}"`, an(24)],
  ['after an empty value', `{ key: '', apiKey: '${an(24)}' }`, an(24)],
  ['after a value that is not secret', `token: 'apiKey', key: 'none', secret: "${an(24)}"`, an(24)],
  ['after a function call', `const token = auth(x); const apiKey = '${an(24)}'`, an(24)],
  ['header call', `headers.set("x-api-key", "${an(24)}");`, an(24)],
  ['storage call', `localStorage.setItem('token', '${an(24)}')`, an(24)],
  ['short curl password', `curl --user admin:s3cr https://x.dev`, 's3cr'],
  ['random value of a plain key', `aes-key: ${an(24)}`, an(24)],
  ['env lookup with a default', `os.environ["API_TOKEN"] = "${an(24)}"`, an(24)],
];

export const privateKey = (kind = 'RSA '): string[] => [
  j('-----BEGIN ', kind, 'PRIVATE', ' KEY-----'),
  ...Array.from({ length: 6 }, (_, i) => an(64, i * 3)),
  an(22, 1) + '==',
  j('-----END ', kind, 'PRIVATE', ' KEY-----'),
];

export { an, hex, word };
