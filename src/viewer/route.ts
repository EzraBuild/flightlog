import { useSyncExternalStore } from 'react';

/**
 * The address after `#`. It needs no server, so it also works in an exported file.
 *
 *   #/                        the session list
 *   #/session/<key>           one session
 *   #/session/<key>/<step>    the same, at one step
 */
export type Route = { page: 'list' } | { page: 'session'; key: string; step: string | null };

export function parseRoute(hash: string): Route {
  const [page, key, step] = hash.replace(/^#?\/?/, '').split('/');
  if (page !== 'session' || !key) return { page: 'list' };
  return { page: 'session', key, step: step ? safeDecode(step) : null };
}

function safeDecode(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

export const sessionHref = (key: string, step?: string): string =>
  `#/session/${key}${step ? `/${encodeURIComponent(step)}` : ''}`;

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

export function useRoute(): Route {
  return parseRoute(useSyncExternalStore(subscribe, () => window.location.hash));
}
