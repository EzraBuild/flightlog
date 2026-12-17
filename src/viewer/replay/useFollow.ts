import { useCallback, useEffect, useRef, useState } from 'react';

const NEAR_PX = 48;
const toEnd = () => document.documentElement.scrollHeight - window.innerHeight - window.scrollY;

/**
 * Keeps the newest step of a replay on screen, like a terminal. Scrolling up stops
 * that, so a step can be read while the replay goes on. Scrolling back down, or
 * `catchUp`, starts it again.
 */
export function useFollow(on: boolean, calm: boolean): { behind: boolean; catchUp: () => void } {
  const [behind, setBehind] = useState(false);
  const following = useRef(true);
  const follow = useCallback((yes: boolean) => {
    following.current = yes;
    setBehind(!yes);
  }, []);

  useEffect(() => {
    if (!on) return;
    following.current = true;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior = calm && !reduced ? 'smooth' : 'instant';
    const keepUp = () => {
      if (following.current && toEnd() > 1) {
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior });
      }
    };
    // New steps and measured heights both change the height of the page.
    const observer = new ResizeObserver(keepUp);
    observer.observe(document.body);

    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0 && window.scrollY > 0) follow(false);
    };
    const onTouch = () => {
      if (toEnd() > NEAR_PX) follow(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (['ArrowUp', 'PageUp', 'Home', 'k'].includes(e.key)) follow(toEnd() <= NEAR_PX);
    };
    const onScroll = () => {
      if (!following.current && toEnd() <= NEAR_PX) follow(true);
    };
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('touchmove', onTouch, { passive: true });
    window.addEventListener('keyup', onKey);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchmove', onTouch);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('scroll', onScroll);
      setBehind(false);
    };
  }, [on, calm, follow]);

  const catchUp = useCallback(() => {
    follow(true);
    window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [follow]);
  return { behind: on && behind, catchUp };
}
