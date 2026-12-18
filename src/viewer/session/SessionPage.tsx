import { useCallback, useEffect, useState } from 'react';
import type { SessionDetail } from '../../core/api';
import { sessionHref } from '../route';
import { BackIcon } from '../ui/icons';
import { SessionView } from './SessionView';
import { fetchSession, RequestError, serverSource, type SessionSource } from './source';
import { useLive } from './useLive';

type State =
  | { state: 'loading' }
  | { state: 'ready'; detail: SessionDetail; source: SessionSource }
  | { state: 'error'; message: string; status: number };

const Back = () => (
  <a className="back label" href="#/">
    <BackIcon />
    All sessions
  </a>
);

/** Opens one session from the local server. */
export function SessionPage({ id, step }: { id: string; step: string | null }) {
  const [state, setState] = useState<State>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const stop = new AbortController();
    fetchSession(id, stop.signal).then(
      (detail) => setState({ state: 'ready', detail, source: serverSource(id) }),
      (err: Error) => {
        if (stop.signal.aborted) return;
        const status = err instanceof RequestError ? err.status : 500;
        setState({ state: 'error', message: err.message, status });
      },
    );
    return () => stop.abort();
  }, [id, attempt]);

  const title = state.state === 'ready' ? state.detail.session.meta.title : '';
  useEffect(() => {
    document.title = title ? `${title} - Flightreel` : 'Flightreel';
    return () => {
      document.title = 'Flightreel';
    };
  }, [title]);

  const hrefOf = useCallback((s: string) => sessionHref(id, s), [id]);
  const onChange = useCallback(
    (detail: SessionDetail) => setState((s) => (s.state === 'ready' ? { ...s, detail } : s)),
    [],
  );
  const live = useLive(id, state.state === 'ready' ? state.detail : null, onChange);

  if (state.state === 'ready') {
    return (
      <SessionView
        detail={state.detail}
        source={state.source}
        hrefOf={hrefOf}
        step={step}
        back={<Back />}
        actions={
          <span className="head-actions">
            {live !== 'quiet' && (
              <span
                className="live label"
                data-state={live}
                title={
                  live === 'live'
                    ? 'The log changed in the last 10 minutes. New steps show up by themselves.'
                    : 'Flightreel is not running, so new steps do not show up.'
                }
              >
                {live === 'live' ? 'Live' : 'Not updating'}
              </span>
            )}
            <a className="button" href={`#/export/${id}`}>
              Export
            </a>
          </span>
        }
      />
    );
  }
  if (state.state === 'loading') {
    return (
      <main className="page session" role="status">
        <header className="session-head">
          <Back />
          <h1>
            Opening the session <span className="dim">Very long ones take a few seconds.</span>
          </h1>
        </header>
        <div className="skeleton" aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i}>
              <i />
              <i />
            </div>
          ))}
        </div>
      </main>
    );
  }
  return (
    <main className="page session">
      <header className="session-head" role="alert">
        <Back />
        <h1>
          Could not open this session.{' '}
          <span className="dim">
            {state.status === 404
              ? 'Its log was deleted or moved.'
              : state.status === 0
                ? 'Flightreel is not running.'
                : state.message}
          </span>
        </h1>
        <p className="what-next">
          {state.status === 0 ? (
            <>
              Start it again with <code>npx flightreel</code>, then try again.
            </>
          ) : (
            'Coding agents delete old sessions by themselves. The list shows what is there now.'
          )}
        </p>
        <button
          type="button"
          className="button"
          onClick={() => {
            setState({ state: 'loading' });
            setAttempt(attempt + 1);
          }}
        >
          Try again
        </button>
      </header>
    </main>
  );
}
