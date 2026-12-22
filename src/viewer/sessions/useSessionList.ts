import { useEffect, useState } from 'react';
import { noteAnswer } from '../locked';
import type { SessionList, SessionRow } from '../../core/api';

const WHILE_READING_MS = 700;
const IDLE_MS = 15_000;
const OFFLINE_MS = 3_000;

export interface ListState {
  list: SessionList | null;
  /** `offline`: the local server does not answer. Otherwise its error message. */
  problem: 'offline' | { message: string } | null;
}

const same = (a: object | null, b: object | null) => JSON.stringify(a) === JSON.stringify(b);

/** Keep the old object for every row that did not change, so only changed rows render again. */
function reuseRows(old: SessionRow[], next: SessionRow[]): SessionRow[] {
  const byKey = new Map(old.map((r) => [r.key, r]));
  return next.map((row) => {
    const before = byKey.get(row.key);
    return before && same(before, row) ? before : row;
  });
}

/** The last list, so coming back from a session shows it at once. */
let last: ListState = { list: null, problem: null };

/**
 * The session list, kept up to date: often while totals are being read, now and
 * then after that, and not at all while the tab is hidden.
 */
export function useSessionList(): ListState {
  const [state, setState] = useState(last);
  useEffect(() => {
    last = state;
  }, [state]);

  useEffect(() => {
    let stopped = false;
    let asking = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let revision = -1;
    let wait = WHILE_READING_MS;

    const ask = async () => {
      if (asking || stopped) return;
      asking = true;
      clearTimeout(timer);
      try {
        const res = await fetch(`/api/sessions?revision=${revision}`);
        if (stopped) return;
        noteAnswer(res.status);
        wait = res.headers.has('x-flightreel-busy') ? WHILE_READING_MS : IDLE_MS;
        if (res.status === 200) {
          const list = (await res.json()) as SessionList;
          revision = list.revision;
          setState((s) => ({
            list: { ...list, sessions: reuseRows(s.list?.sessions ?? [], list.sessions) },
            problem: null,
          }));
        } else if (res.status === 204) {
          setState((s) => (s.problem ? { ...s, problem: null } : s));
        } else {
          const { error } = (await res.json()) as { error: string };
          wait = OFFLINE_MS;
          setState((s) => ({ ...s, problem: { message: error } }));
        }
      } catch {
        wait = OFFLINE_MS;
        revision = -1; // The server may come back with another list.
        if (!stopped) setState((s) => ({ ...s, problem: 'offline' }));
      } finally {
        asking = false;
        if (!stopped && !document.hidden) timer = setTimeout(() => void ask(), wait);
      }
    };
    const onVisible = () => {
      if (!document.hidden) void ask();
    };

    void ask();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return state;
}
