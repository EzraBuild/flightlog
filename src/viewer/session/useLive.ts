import { useEffect, useState } from 'react';
import { noteAnswer } from '../locked';
import { applyChange, isChange, type SessionChange, type SessionDetail } from '../../core/api';

/** A session that changed this recently is probably still running: look often. */
const ACTIVE_MS = 10 * 60_000;
const OFTEN_MS = 2_000;
// Asking costs the server one look at the file, so even quiet sessions are asked about now and then.
const NOW_AND_THEN_MS = 8_000;

export type LiveState = 'live' | 'quiet' | 'offline';

/**
 * Keeps an open session up to date while its agent writes to the log. Asks the
 * local server with the last version it has, so an unchanged log costs nothing.
 */
export function useLive(
  id: string,
  detail: SessionDetail | null,
  onChange: (next: SessionDetail) => void,
): LiveState {
  const [changedAt, setChangedAt] = useState(0);
  const [offline, setOffline] = useState(false);
  // The clock moves on by itself, so a session that stops changing stops being "live".
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, []);
  const endedAt = detail?.session.meta.endedAt ?? null;

  useEffect(() => {
    const print = detail?.print;
    if (!detail || !print) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const recent = () =>
      Date.now() - Math.max(changedAt, endedAt ?? 0) < ACTIVE_MS ? OFTEN_MS : NOW_AND_THEN_MS;
    const ask = async () => {
      if (stopped || document.hidden) return;
      try {
        const res = await fetch(`/api/sessions/${id}?since=${encodeURIComponent(print)}`);
        if (stopped) return;
        noteAnswer(res.status);
        setOffline(false);
        if (res.status === 200) {
          const body = (await res.json()) as SessionDetail | SessionChange;
          // Only what changed: put it in place, or ask for everything when it does not fit.
          let next = isChange(body) ? applyChange(detail, body) : body;
          if (next === null || isChange(next)) {
            const all = await fetch(`/api/sessions/${id}`);
            noteAnswer(all.status);
            if (!all.ok) throw new Error(`HTTP ${all.status}`);
            next = (await all.json()) as SessionDetail;
          }
          if (stopped) return;
          const at = Date.now();
          setChangedAt(at);
          setNow(at);
          onChange(next);
          return; // The new version starts the next round.
        }
      } catch {
        if (!stopped) setOffline(true);
      }
      if (!stopped) timer = setTimeout(() => void ask(), recent());
    };
    timer = setTimeout(() => void ask(), recent());
    const onVisible = () => {
      if (!document.hidden) void ask();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [id, detail, endedAt, changedAt, onChange]);

  if (offline) return 'offline';
  return now - Math.max(changedAt, endedAt ?? 0) < ACTIVE_MS ? 'live' : 'quiet';
}
