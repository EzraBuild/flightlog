import { useLayoutEffect, useRef } from 'react';
import { useLocked } from './locked';
import { useRoute } from './route';
import { Locked } from './session/Locked';
import { ExportPage } from './session/ExportPage';
import { SearchPage } from './search/SearchPage';
import { SessionPage } from './session/SessionPage';
import { SessionsPage } from './sessions/SessionsPage';
import { Logo, SearchIcon } from './ui/icons';
import { ThemeToggle } from './ui/ThemeToggle';

/** Where the list was scrolled to, so "All sessions" goes back to the same place. */
let listScroll = 0;

export function App() {
  const route = useRoute();
  const locked = useLocked();
  const key =
    route.page === 'list'
      ? null
      : route.page === 'search'
        ? 'search'
        : `${route.page}/${route.key}`;
  const before = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (before.current === key) return;
    window.scrollTo(0, key === null ? listScroll : 0);
    before.current = key;
  }, [key]);
  useLayoutEffect(() => {
    if (key !== null) return;
    const remember = () => (listScroll = window.scrollY);
    window.addEventListener('scroll', remember, { passive: true });
    return () => window.removeEventListener('scroll', remember);
  }, [key]);

  return (
    <div className="frame">
      <header className="topbar">
        <a className="brand" href="#/">
          <Logo />
          Flightreel
        </a>
        <a
          className="topbar-link"
          href="#/search"
          aria-label="Search all sessions"
          aria-current={route.page === 'search' ? 'page' : undefined}
        >
          <SearchIcon />
          <span aria-hidden="true">Search all sessions</span>
        </a>
        <span className="label topbar-note">
          Local only<span className="wide">: nothing leaves this computer</span>
        </span>
        <ThemeToggle />
      </header>
      {locked ? (
        <Locked />
      ) : route.page === 'session' ? (
        <SessionPage key={route.key} id={route.key} step={route.step} />
      ) : route.page === 'export' ? (
        <ExportPage key={route.key} id={route.key} />
      ) : route.page === 'search' ? (
        <SearchPage />
      ) : (
        <SessionsPage />
      )}
    </div>
  );
}
