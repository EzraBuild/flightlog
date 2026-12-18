import { useCallback, useMemo } from 'react';
import type { ExportData } from '../../core/export';
import { formatCount, formatDay } from '../../core/format';
import { SPEEDS } from '../../core/replay';
import { useRoute } from '../route';
import { SessionView } from '../session/SessionView';
import type { SessionSource } from '../session/source';
import { Logo } from '../ui/icons';
import { ThemeToggle } from '../ui/ThemeToggle';

/** Subagents in an exported file are in it already, or were left out on purpose. */
const SOURCE: SessionSource = {
  subagent: () => Promise.reject(new Error('This subagent was left out of the file.')),
};

/** A session in a file of its own: the same page as in the app, without the list. */
export function ExportApp({ data }: { data: ExportData }) {
  const route = useRoute();
  const { detail } = data;
  const hrefOf = useCallback(
    (step: string) => `#/session/${detail.key}/${encodeURIComponent(step)}`,
    [detail.key],
  );
  // `#/play` starts the replay right away, for links that say "watch this". `#/play/5` at 5x.
  const play = useMemo(() => {
    const m = /^#\/play(?:\/(\d+))?$/.exec(window.location.hash);
    if (!m) return null;
    const speed = SPEEDS.find((s) => String(s) === m[1]);
    return speed ?? true;
  }, []);
  const step = route.page === 'session' && route.key === detail.key ? route.step : null;
  const notes: string[] = [`Exported ${formatDay(data.exportedAt)}`];
  notes.push(
    data.redacted
      ? `${formatCount(data.removed)} secrets and personal details removed`
      : 'Nothing removed',
  );
  if (!data.fileContents) notes.push('File contents left out');
  if (data.subagentsLeftOut > 0)
    notes.push(`${formatCount(data.subagentsLeftOut)} subagents left out`);
  return (
    <div className="frame">
      <header className="topbar">
        <span className="brand">
          <Logo />
          Flightreel
        </span>
        <span className="label topbar-note">
          <span className="wide">{notes.join(' / ')}</span>
          <span className="narrow">Exported session</span>
        </span>
        <ThemeToggle />
      </header>
      <SessionView
        detail={detail}
        source={SOURCE}
        hrefOf={hrefOf}
        step={step}
        autoplay={play ?? false}
      />
    </div>
  );
}
