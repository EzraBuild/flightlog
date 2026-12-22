import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { request, type IncomingHttpHeaders, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyChange,
  isChange,
  type SessionChange,
  type SessionDetail,
  type SessionList,
  type SubagentDetail,
} from '../../src/core/api';
import { accessKey, hasKey, isKey } from '../../src/node/access';
import { SessionIndex } from '../../src/node/index-store';
import { browserCommand } from '../../src/node/open-browser';
import { startServer } from '../../src/node/server';
import { writeSessions } from '../support/synthetic';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'flightreel-server-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const viewerDir = path.join(tmp, 'viewer');
mkdirSync(path.join(viewerDir, 'assets'), { recursive: true });
writeFileSync(path.join(viewerDir, 'index.html'), '<!doctype html><title>viewer</title>');
writeFileSync(path.join(viewerDir, 'theme.js'), '');
writeFileSync(path.join(viewerDir, 'assets', 'app-1a2b.js'), '');
writeFileSync(path.join(tmp, 'secret.txt'), 'outside the viewer folder');

writeFileSync(
  path.join(tmp, 'template.html'),
  '<!doctype html><title>x</title><script id="flightreel-data" type="application/json"></script>',
);
const files = { template: path.join(tmp, 'template.html'), grammars: path.join(tmp, 'grammars') };

const KEY = 'test-key-0123456789abcdef';
let n = 0;
let claude: string;
let index: SessionIndex;
let server: Server;
let url: string;

beforeEach(async () => {
  claude = path.join(tmp, `claude-${++n}`);
  writeSessions(claude, 2, () => 120);
  const none = path.join(tmp, 'none');
  index = new SessionIndex({
    roots: { claude, codex: none, gemini: none },
    home: path.join(tmp, `home-${n}`),
  });
  ({ server, url } = await startServer({
    port: 0,
    key: KEY,
    viewerDir,
    index,
    exportFiles: files,
  }));
});
afterEach(() => new Promise((done) => server.close(done)));

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}
/**
 * Plain HTTP request, because fetch() does not let us set Host or send `..` in a path.
 * It has the key, as the page has after opening the link from the terminal.
 */
const get = (pathname: string, headers: Record<string, string> = {}, method = 'GET') =>
  new Promise<Reply>((resolve, reject) => {
    const { hostname, port } = new URL(url);
    const all = { cookie: `flightreel=${KEY}`, ...headers };
    request({ hostname, port, path: pathname, method, headers: all }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body }));
    })
      .on('error', reject)
      .end();
  });
const list = async () => JSON.parse((await get('/api/sessions')).body) as SessionList;

describe('GET /api/sessions', () => {
  it('lists sessions first and fills in totals later', async () => {
    const first = await list();
    expect(first.sessions).toHaveLength(2);
    expect(first.sessions[0]!.title).toMatch(/^Task 1:/);
    await index.refresh();
    const done = await list();
    expect(done.reading).toBeNull();
    expect(done.revision).toBeGreaterThan(first.revision);
    const [row] = done.sessions;
    expect(row).toMatchObject({ state: 'ready', agent: 'claude-code', branch: 'main' });
    expect(row!.totals).toMatchObject({ unpriced: 0, commandsFailed: 1 });
    expect(row!.totals!.costUsd).toBeGreaterThan(0);
  });

  it('does not make later requests wait for a slow search', async () => {
    await list();
    await index.refresh();
    // Now pretend the next search takes forever.
    let found = () => {};
    index.open = () => new Promise((resolve) => (found = () => resolve([])));
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 60_000);
    const reply = await get('/api/sessions');
    expect(JSON.parse(reply.body).sessions).toHaveLength(2);
    expect(reply.headers['x-flightreel-busy']).toBe('1');
    found();
    vi.restoreAllMocks();
  });

  it('answers "nothing new" without a body', async () => {
    await list();
    await index.refresh();
    const { revision } = await list();
    const same = await get(`/api/sessions?revision=${revision}`);
    expect(same.status).toBe(204);
    expect(same.body).toBe('');
  });

  it('says where it looked and what it could not read', async () => {
    const { sources, sessions } = await list();
    expect(sources.map((s) => [s.agent, s.found])).toEqual([
      ['claude-code', true],
      ['codex', false],
      ['gemini', false],
    ]);
    // Session addresses must not contain local paths.
    expect(sessions.every((s) => /^[0-9a-f]{16}$/.test(s.key))).toBe(true);
  });

  it('reports a log folder that is not a folder', async () => {
    const file = path.join(tmp, `not-a-folder-${n}`);
    writeFileSync(file, '');
    const broken = new SessionIndex({
      roots: { claude: file, codex: file, gemini: file },
      home: path.join(tmp, `broken-${n}`),
    });
    await broken.open();
    expect(new Set(broken.problems.map((p) => p.agent)).size).toBe(3);
  });
});

describe('GET /api/sessions/<key>', () => {
  const detail = async (key: string) =>
    JSON.parse((await get(`/api/sessions/${key}`)).body) as SessionDetail;

  it('opens a session, and reads it again only when the log changed', async () => {
    const { key } = (await list()).sessions[0]!;
    const first = await detail(key);
    expect(first.session.steps.length).toBeGreaterThan(100);
    expect(first.session.meta.title).toMatch(/^Task 1:/);
    const { file } = first.session.meta;
    const more = { type: 'user', uuid: 'new', message: { role: 'user', content: 'One more' } };
    appendFileSync(file, JSON.stringify(more) + '\n');
    const second = await detail(key);
    expect(second.session.steps).toHaveLength(first.session.steps.length + 1);
  });

  it('answers "nothing new" until the log changes', async () => {
    const { key } = (await list()).sessions[0]!;
    const first = await detail(key);
    expect(first.print).toMatch(/\d/);
    const ask = () => get(`/api/sessions/${key}?since=${encodeURIComponent(first.print!)}`);
    expect((await ask()).status).toBe(204);
    const more = { type: 'user', uuid: 'later', message: { role: 'user', content: 'Later' } };
    appendFileSync(first.session.meta.file, JSON.stringify(more) + '\n');
    const changed = await ask();
    expect(changed.status).toBe(200);
    expect((JSON.parse(changed.body) as SessionDetail).print).not.toBe(first.print);
  });

  it('sends only the steps that are new or changed since the version the page has', async () => {
    const { key } = (await list()).sessions[0]!;
    const first = await detail(key);
    const { file, sessionId, cwd } = first.session.meta;
    const at = Date.parse('2030-01-01T00:00:00Z');
    const add = (r: object) =>
      appendFileSync(file, JSON.stringify({ sessionId, cwd, ...r }) + '\n');
    const since = async (version: SessionDetail) => {
      const reply = await get(`/api/sessions/${key}?since=${encodeURIComponent(version.print!)}`);
      return JSON.parse(reply.body) as SessionDetail | SessionChange;
    };
    const n = first.session.steps.length;

    add({
      type: 'assistant',
      uuid: 'call',
      timestamp: new Date(at).toISOString(),
      message: {
        id: 'msg_call',
        model: 'claude-opus-5-5',
        content: [
          { type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'pnpm test' } },
        ],
      },
    });
    const one = await since(first);
    expect(isChange(one)).toBe(true);
    if (!isChange(one)) return;
    expect(one.change).toMatchObject({ from: n, total: n + 1 });
    expect(one.change.steps).toMatchObject([{ kind: 'tool', status: 'pending' }]);
    const second = applyChange(first, one)!;
    expect(second).toEqual(await detail(key));

    // Its result changes a step the page already has: that one is sent again.
    add({
      type: 'user',
      uuid: 'result',
      timestamp: new Date(at + 1000).toISOString(),
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'ok' }],
      },
    });
    const two = await since(second);
    if (!isChange(two)) throw new Error('expected a change');
    expect(two.change).toMatchObject({ from: n, total: n + 1 });
    expect(two.change.steps).toMatchObject([{ status: 'ok' }]);
    expect(applyChange(second, two)).toEqual(await detail(key));

    // A page at an older version gets everything.
    const old = await since(first);
    expect(isChange(old)).toBe(false);
    expect(old).toEqual(await detail(key));
  });

  it('sends everything again when the log was rewritten', async () => {
    const { key } = (await list()).sessions[0]!;
    const first = await detail(key);
    const { file } = first.session.meta;
    const lines = readFileSync(file, 'utf8').split('\n');
    writeFileSync(file, lines.slice(0, 20).join('\n') + '\n');
    const reply = await get(`/api/sessions/${key}?since=${encodeURIComponent(first.print!)}`);
    const body = JSON.parse(reply.body) as SessionDetail | SessionChange;
    if (isChange(body)) expect(applyChange(first, body)).toEqual(await detail(key));
    else expect(body).toEqual(await detail(key));
    expect((await detail(key)).session.steps.length).toBeLessThan(first.session.steps.length);
  });

  it('loads the steps of a subagent when asked', async () => {
    const { key } = (await list()).sessions[0]!;
    const { file } = (await detail(key)).session.meta;
    const dir = path.join(file.replace(/\.jsonl$/, ''), 'subagents');
    mkdirSync(dir, { recursive: true });
    const record = {
      type: 'user',
      uuid: 'sub-1',
      timestamp: '2026-06-01T10:00:00Z',
      message: { role: 'user', content: 'Look around' },
    };
    writeFileSync(path.join(dir, 'agent-x1.jsonl'), JSON.stringify(record) + '\n');
    writeFileSync(path.join(dir, 'agent-x1.meta.json'), '{"description":"Look"}');

    const opened = await detail(key);
    expect(opened.agents).toMatchObject({ x1: { parent: null } });
    const host = opened.session.steps.find((s) => s.kind === 'tool' && s.subagent);
    expect(host).toMatchObject({ subagent: { agentId: 'x1', unloaded: true, steps: [] } });
    const reply = await get(`/api/sessions/${key}/agents/x1`);
    const { steps } = JSON.parse(reply.body) as SubagentDetail;
    expect(steps).toMatchObject([{ kind: 'prompt', text: { text: 'Look around' } }]);

    // While it runs, its version changes and asking again gives its new steps.
    const more = { ...record, uuid: 'sub-2', message: { role: 'user', content: 'And more' } };
    appendFileSync(path.join(dir, 'agent-x1.jsonl'), JSON.stringify(more) + '\n');
    const grown = await detail(key);
    expect(grown.agents.x1!.print).not.toBe(opened.agents.x1!.print);
    const again = JSON.parse((await get(`/api/sessions/${key}/agents/x1`)).body) as SubagentDetail;
    expect(again.steps).toHaveLength(2);

    // Its totals are known once the session has been read in full.
    const none = path.join(tmp, 'none');
    const later = new SessionIndex({ roots: { claude, codex: none, gemini: none }, home: none });
    await later.open();
    await later.refresh();
    const entry = [...later.entries.values()].find((e) => e.file.file === file)!;
    expect(entry.summary!.subagents.x1).toMatchObject({ steps: 2, prompts: 2 });
  });

  it('says what does not exist', async () => {
    const { key } = (await list()).sessions[0]!;
    for (const p of [
      '0000000000000000',
      `${key}/agents/nope`,
      `${key}/other`,
      `${key}/agents/a/b`,
    ]) {
      const reply = await get(`/api/sessions/${p}`);
      expect(reply.status, p).toBe(404);
      expect(JSON.parse(reply.body).error, p).not.toBe('');
    }
    expect((await get('/api/elsewhere')).status).toBe(404);
  });
});

describe('the key', () => {
  it('is needed for every request for data', async () => {
    for (const cookie of ['', 'flightreel=wrong-key-0123456789ab', `other=${KEY}`]) {
      for (const p of ['/api/sessions', '/api/search?q=x']) {
        const reply = await get(p, { cookie });
        expect(reply.status, `${p} ${cookie}`).toBe(401);
        expect(JSON.parse(reply.body).error).toMatch(/link it printed in the terminal/);
      }
    }
    expect((await get('/api/sessions', { cookie: `a=b; flightreel=${KEY}` })).status).toBe(200);
  });

  it('comes from the link, which keeps it in a cookie and leaves it out of the address', async () => {
    const reply = await get(`/?token=${KEY}`, { cookie: '' });
    expect(reply.status).toBe(302);
    expect(reply.headers.location).toBe('/');
    expect(reply.headers['set-cookie']).toEqual([
      `flightreel=${KEY}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`,
    ]);
    // A wrong key gets the page, which says what to do, and no cookie.
    const wrong = await get('/?token=nope', { cookie: '' });
    expect(wrong.status).toBe(200);
    expect(wrong.headers['set-cookie']).toBeUndefined();
  });

  it('is not needed for the files of the page, which hold no data', async () => {
    expect((await get('/', { cookie: '' })).status).toBe(200);
    expect((await get('/assets/app-1a2b.js', { cookie: '' })).status).toBe(200);
  });

  it('is made once, kept where only this user can read it, and reused', async () => {
    const home = path.join(tmp, 'key-home');
    const key = await accessKey(home);
    expect(isKey(key)).toBe(true);
    expect(await accessKey(home)).toBe(key);
    expect(readFileSync(path.join(home, 'token'), 'utf8').trim()).toBe(key);
    if (process.platform !== 'win32') {
      expect(statSync(path.join(home, 'token')).mode & 0o777).toBe(0o600);
      expect(statSync(home).mode & 0o777).toBe(0o700);
    }
    // A damaged one is replaced.
    writeFileSync(path.join(home, 'token'), 'short');
    const next = await accessKey(home);
    expect(next).not.toBe(key);
    expect(isKey(next)).toBe(true);
    // A folder that can't be written still gives a key for this run.
    const file = path.join(tmp, 'key-file');
    writeFileSync(file, '');
    expect(isKey(await accessKey(file))).toBe(true);
  });

  it('compares cookies by name and value', () => {
    expect(hasKey(`flightreel=${KEY}`, KEY)).toBe(true);
    expect(hasKey(` x=1 ;flightreel=${KEY} `, KEY)).toBe(true);
    expect(hasKey(`flightreel=${KEY}x`, KEY)).toBe(false);
    expect(hasKey(`notflightreel=${KEY}`, KEY)).toBe(false);
    expect(hasKey(undefined, KEY)).toBe(false);
  });
});

describe('privacy of the local server', () => {
  it('refuses requests for another host name (DNS rebinding)', async () => {
    const { port } = new URL(url);
    expect((await get('/api/sessions', { host: `evil.example:${port}` })).status).toBe(403);
    expect((await get('/', { host: 'evil.example' })).status).toBe(403);
    expect((await get('/', { host: `localhost:${port}` })).status).toBe(200);
  });

  it('refuses data requests that come from another website', async () => {
    for (const site of ['cross-site', 'same-site']) {
      expect((await get('/api/sessions', { 'sec-fetch-site': site })).status).toBe(403);
    }
    expect((await get('/api/sessions', { 'sec-fetch-site': 'same-origin' })).status).toBe(200);
    // Following a link to the page itself is fine.
    expect((await get('/', { 'sec-fetch-site': 'cross-site' })).status).toBe(200);
  });

  it('lets the page load and contact nothing but this server', async () => {
    const policy = (await get('/')).headers['content-security-policy'];
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("connect-src 'self'");
    expect(policy).not.toMatch(/https?:|\*/);
  });

  it('serves only files of the viewer, and only reads', async () => {
    for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%5csecret.txt', '/nope.js']) {
      expect((await get(p)).status).toBe(404);
    }
    expect((await get('/', {}, 'POST')).status).toBe(405);
  });

  it('lets browsers keep only files with a hash in their name', async () => {
    expect((await get('/assets/app-1a2b.js')).headers['cache-control']).toContain('immutable');
    expect((await get('/theme.js')).headers['cache-control']).toBe('no-cache');
  });
});

describe('browserCommand', () => {
  it('uses the opener of each system, with the address as one argument', () => {
    const address = 'http://127.0.0.1:4747';
    expect(browserCommand(address, 'darwin')).toEqual(['open', [address]]);
    expect(browserCommand(address, 'linux')).toEqual(['xdg-open', [address]]);
    expect(browserCommand(address, 'win32')[1].at(-1)).toBe(address);
  });
});
