import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { LiveIndex } from './api.js';
import type { SessionIndex } from './index-store.js';
import { serveStatic } from './static.js';

export interface ServerOptions {
  port: number;
  viewerDir: string;
  index: SessionIndex;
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
  const text = JSON.stringify(body);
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
  let port = opts.port;

  const api = async (url: URL, res: ServerResponse): Promise<void> => {
    if (url.pathname !== '/api/sessions') {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }
    try {
      const list = await live.list();
      if (live.busy) res.setHeader('x-flightreel-busy', '1');
      // The viewer asks often. Answer "nothing new" without sending the list again.
      if (url.searchParams.get('revision') === String(list.revision)) res.writeHead(204).end();
      else sendJson(res, 200, list);
    } catch (err) {
      sendJson(res, 500, { error: (err as Error).message });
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
    if (path.startsWith('/api/')) {
      void api(new URL(path, `http://${HOST}`), res);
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
