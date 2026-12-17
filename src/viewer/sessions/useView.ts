import { useState } from 'react';
import { DEFAULT_VIEW, SORTS, type View } from './view';

const KEY = 'flightreel-view';

function load(): View {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Partial<View>;
    const view = { ...DEFAULT_VIEW, ...saved };
    return Object.hasOwn(SORTS, view.sort) ? view : DEFAULT_VIEW;
  } catch {
    return DEFAULT_VIEW;
  }
}

/**
 * Filters and sorting. They survive a reload of this tab, but stay out of the
 * address: that would put project paths in the browser history.
 */
export function useView(): [View, (part: Partial<View>) => void] {
  const [view, setView] = useState(load);
  const change = (part: Partial<View>) => {
    const next = { ...view, ...part };
    setView(next);
    try {
      sessionStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Storage is blocked: the view lasts until a reload.
    }
  };
  return [view, change];
}
