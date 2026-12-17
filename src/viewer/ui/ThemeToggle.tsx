import { useSyncExternalStore } from 'react';
import { MoonIcon, SunIcon } from './icons';

type Theme = 'dark' | 'light';
const KEY = 'flightreel-theme';
const system = window.matchMedia('(prefers-color-scheme: light)');
const listeners = new Set<() => void>();

/** theme.js sets data-theme when a theme was saved. Without it the system decides. */
const current = (): Theme =>
  (document.documentElement.dataset.theme as Theme | undefined) ??
  (system.matches ? 'light' : 'dark');

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  system.addEventListener('change', onChange);
  return () => {
    listeners.delete(onChange);
    system.removeEventListener('change', onChange);
  };
}

function choose(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // Storage is blocked: the choice lasts until the page is closed.
  }
  for (const l of listeners) l();
}

export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribe, current);
  const other = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={`Use ${other} theme`}
      title={`Use ${other} theme`}
      onClick={() => choose(other)}
    >
      {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
    </button>
  );
}
