import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { hasKey, keyCookie, LOCKED, sameKey } from './access.js';
import { LiveIndex } from './api.js';
import type { SessionIndex } from './index-store.js';
import type { ExportFiles } from './export.js';
import { Exports, optionsOf } from './exports.js';
import { NotFound } from './open.js';
import { search } from './search.js';
import { OpenSessions } from './sessions.js';
import { SEARCH_KINDS, type SearchKind } from '../core/search.js';
import { serveStatic } from './static.js';

export interface ServerOptions {
  port: number;
  /** The key pages need to read sessions (see access.ts). */
  key: string;
  viewerDir: string;
  index: SessionIndex;
  exportFiles: ExportFiles;
  /** Built worker script for search. Without it, search runs in this thread. */
  searchWorker?: string;
}

const HOST = '127.0.0.1';

/**
 * The page shows text from logs, which can contain anything. It may load only
 * its own files and talk only to this server, so nothing can leave the computer.
 */
const SECURITY_HEADERS = {
  'content-security-policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
};

/**
 * Session logs are private, and any website can send requests to localhost.
 * Accept only our own address as Host (stops DNS rebinding) and refuse requests
 * that a browser marks as coming from another site.
 */
function isTrusted(req: IncomingMessage, port: number): boolean {
  const hosts = [`${HOST}:${port}`, `localhost:${port}`];
  if (!hosts.includes(req.headers.host ?? '')) return false;
  const site = req.headers['sec-fetch-site'];
  const isApi = (req.url ?? '').startsWith('/api/');
  return !isApi || site === undefined || site === 'same-origin' || site === 'none';
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  sendText(res, JSON.stringify(body), status);
}

function sendText(res: ServerResponse, text: string, status = 200): void {
  res
    .writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(text),
      'cache-control': 'no-store',
    })
    .end(text);
}

export async function startServer(opts: ServerOptions): Promise<{ server: Server; url: string }> {
  const live = new LiveIndex(opts.index);
  const open = new OpenSessions();
  const exports = new Exports(opts.exportFiles);
  let port = opts.port;

  const list = async (url: URL, res: ServerResponse): Promise<void> => {
    const sessions = await live.list();
    if (live.busy) res.setHeader('x-flightreel-busy', '1');
    // The viewer asks often. Answer "nothing new" without sending the list again.
    if (url.searchParams.get('revision') === String(sessions.revision)) res.writeHead(204).end();
    else sendJson(res, 200, sessions);
  };

  /**
   * /api/sessions, /api/sessions/<key>, /api/sessions/<key>/agents/<id>,
   * /api/sessions/<key>/export (what it removes) and /api/sessions/<key>/export/file
   */
  const route = async (url: URL, res: ServerResponse): Promise<void> => {
    const [, , resource, key, part, sub, ...rest] = url.pathname.split('/');
    if (resource !== 'sessions' || rest.length) throw new NotFound('Not found');
    if (key === undefined) return list(url, res);
    const entry = await live.find(key);
    if (!entry) throw new NotFound('This session is no longer on this computer.');
    if (part === undefined) {
      // The page asks every few seconds whether the agent has written more.
      const body = await open.answer(key, entry, url.searchParams.get('since'));
      if (body === null) return void res.writeHead(204).end();
      return sendText(res, body);
    }
    if (part === 'agents' && sub) {
      return sendJson(res, 200, await open.subagent(entry, decodeURIComponent(sub)));
    }
    if (part !== 'export') throw new NotFound('Not found');
    const options = optionsOf(url.searchParams);
    if (sub === undefined) return sendJson(res, 200, await exports.preview(key, entry, options));
    if (sub !== 'file') throw new NotFound('Not found');
    const { html, name } = await exports.run(key, entry, options);
    res
      .writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-length': Buffer.byteLength(html),
        'content-disposition': `attachment; filename="${name}"`,
        'cache-control': 'no-store',
      })
      .end(html);
  };

  /** /api/search?q=<text>&kind=<kind>: one JSON line per session with matches, as they are found. */
  const find = async (url: URL, res: ServerResponse): Promise<void> => {
    const query = url.searchParams.get('q') ?? '';
    const wanted = url.searchParams.get('kind') ?? 'all';
    const kind = (Object.hasOwn(SEARCH_KINDS, wanted) ? wanted : 'all') as SearchKind;
    await live.list();
    const stop = new AbortController();
    res.on('close', () => stop.abort());
    res.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
    });
    await search(
      [...opts.index.entries.values()],
      query,
      kind,
      (event) => res.write(JSON.stringify(event) + '\n'),
      {
        signal: stop.signal,
        home: opts.index.home,
        ...(opts.searchWorker ? { workerFile: opts.searchWorker } : {}),
      },
    );
    res.end();
  };

  const api = async (url: URL, res: ServerResponse): Promise<void> => {
    try {
      if (url.pathname === '/api/search') return await find(url, res);
      await route(url, res);
    } catch (err) {
      const status = err instanceof NotFound ? 404 : 500;
      sendJson(res, status, { error: (err as Error).message });
    }
  };

  const server = createServer((req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    if (!isTrusted(req, port)) {
      res.writeHead(403, { 'content-type': 'text/plain' }).end('Forbidden');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    const path = req.url ?? '/';
    const url = new URL(path, `http://${HOST}`);
    // The link from the terminal: keep its key in a cookie and take it out of the address.
    // Browsers keep a #/session/... part through the redirect.
    const given = url.searchParams.get('token');
    if (url.pathname === '/' && given !== null && sameKey(given, opts.key)) {
      res.writeHead(302, { location: '/', 'set-cookie': keyCookie(opts.key) }).end();
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      if (!hasKey(req.headers.cookie, opts.key)) return sendJson(res, 401, { error: LOCKED });
      void api(url, res);
      return;
    }
    if (serveStatic(opts.viewerDir, path, res)) return;
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, HOST, () => {
      server.off('error', reject);
      resolve();
    });
  });
  port = (server.address() as AddressInfo).port;
  // Start looking before the page asks. If it fails, the page asks again and shows why.
  live.list().catch(() => {});
  return { server, url: `http://${HOST}:${port}` };
}
