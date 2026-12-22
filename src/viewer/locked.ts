import { useSyncExternalStore } from 'react';

let locked = false;
const listeners = new Set<() => void>();

/**
 * Call with the status of every answer from the local server. 401 means the page
 * was opened without the key, and nothing on it can work until it is.
 */
export function noteAnswer(status: number): void {
  if (status !== 401 || locked) return;
  locked = true;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** True once the server refused the page for want of the key. */
export const useLocked = (): boolean => useSyncExternalStore(subscribe, () => locked);
