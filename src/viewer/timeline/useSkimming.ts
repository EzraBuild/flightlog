import { useEffect, useState } from 'react';

/** Pixels between two scroll events that nobody can read along with. */
const FAST_PX = 250;
/** Fast events in a row before it counts: a single jump does not. */
const IN_A_ROW = 3;
const SETTLE_MS = 90;

/** True while the window scrolls too fast to read, like when the scrollbar is dragged. */
export function useSkimming(): boolean {
  const [skimming, setSkimming] = useState(false);
  useEffect(() => {
    let y = window.scrollY;
    let at = 0;
    let fast = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      const moved = Math.abs(window.scrollY - y);
      y = window.scrollY;
      // Small corrections by the list itself come in between and mean nothing.
      if (moved < FAST_PX) return;
      const now = performance.now();
      fast = now - at < SETTLE_MS ? fast + 1 : 1;
      at = now;
      if (fast < IN_A_ROW) return;
      setSkimming(true);
      clearTimeout(timer);
      timer = setTimeout(() => setSkimming(false), SETTLE_MS);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      clearTimeout(timer);
    };
  }, []);
  return skimming;
}
