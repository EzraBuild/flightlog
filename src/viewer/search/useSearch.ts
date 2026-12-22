import { useEffect, useState } from 'react';
import { noteAnswer } from '../locked';
import type { SearchEvent, SearchKind, SessionHits } from '../../core/search';

export interface SearchState {
  query: string;
  kind: SearchKind;
  sessions: SessionHits[];
  progress: { done: number; total: number } | null;
  finished: { sessions: number; hits: number; ms: number } | null;
  error: string | null;
}

const idle = (query: string, kind: SearchKind): SearchState => ({
  query,
  kind,
  sessions: [],
  progress: null,
  finished: null,
  error: null,
});

/** The last results, so coming back from a session shows them at once. */
let last: SearchState | null = null;

/** Search all sessions. Results come in while the logs are read; a new query stops the old one. */
export function useSearch(query: string, kind: SearchKind): SearchState {
  const q = query.trim();
  const [state, setState] = useState<SearchState>(() =>
    last && last.query === q && last.kind === kind ? last : idle(q, kind),
  );
  if (state.query !== q || state.kind !== kind) setState(idle(q, kind));

  useEffect(() => {
    if (!q || (last && last.query === q && last.kind === kind && last.finished)) return;
    const stop = new AbortController();
    const update = (change: (s: SearchState) => SearchState) =>
      setState((s) => {
        const next = change(s);
        last = next;
        return next;
      });
    const handle = (e: SearchEvent) => {
      if (e.type === 'session') {
        // A session can come again with more matches: from its search text first, its log later.
        const { type: _type, ...hits } = e;
        update((s) => {
          const at = s.sessions.findIndex((x) => x.key === hits.key);
          const sessions = [...s.sessions];
          if (at === -1) sessions.push(hits);
          else sessions[at] = hits;
          return { ...s, sessions };
        });
      } else if (e.type === 'progress') update((s) => ({ ...s, progress: e }));
      else update((s) => ({ ...s, finished: e, progress: null }));
    };
    // Wait for the typing to stop before reading gigabytes of logs.
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?${new URLSearchParams({ q, kind })}`, {
          signal: stop.signal,
        });
        noteAnswer(res.status);
        if (!res.ok || !res.body) throw new Error(`The server answered ${res.status}.`);
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let rest = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const lines = (rest + value).split('\n');
          rest = lines.pop()!;
          for (const line of lines) if (line) handle(JSON.parse(line) as SearchEvent);
        }
      } catch (err) {
        if (stop.signal.aborted) return;
        const message =
          err instanceof TypeError ? 'Flightreel is not running.' : (err as Error).message;
        update((s) => ({ ...s, error: message, progress: null }));
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [q, kind]);

  return state;
}
