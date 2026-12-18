import type { ReactNode } from 'react';
import type { SessionDetail } from '../../core/api';
import { formatCount, formatDay, formatTime, tildePath } from '../../core/format';
import { AGENT_LABEL } from '../../core/model';
import { Notice } from '../ui/Notice';

const damagedLines = (n: number) => `${formatCount(n)} damaged ${n === 1 ? 'line' : 'lines'}`;

interface HeadProps {
  detail: SessionDetail;
  back: ReactNode;
  actions?: ReactNode;
}

export function SessionHead({ detail, back, actions }: HeadProps) {
  const { meta } = detail.session;
  const { startedAt, endedAt } = meta;
  const day = startedAt === null ? null : formatDay(startedAt);
  const sameDay = day !== null && endedAt !== null && day === formatDay(endedAt);
  return (
    <header className="session-head">
      {(back || actions) && (
        <div className="head-bar">
          {back}
          {actions}
        </div>
      )}
      <h1>{meta.title}</h1>
      <p className="facts-line">
        <span>{AGENT_LABEL[meta.agent]}</span>
        {meta.cwd && <span>{tildePath(meta.cwd, detail.home)}</span>}
        {meta.gitBranch && <span>{meta.gitBranch}</span>}
        {meta.models.length > 0 && <span>{meta.models.join(', ')}</span>}
        {startedAt !== null && (
          <span>
            {day}, {formatTime(startedAt)}
            {endedAt !== null && (
              <>
                {' to '}
                {sameDay ? '' : `${formatDay(endedAt)}, `}
                {formatTime(endedAt)}
              </>
            )}
          </span>
        )}
      </p>
    </header>
  );
}

/** What could not be read from the log. */
export function SessionProblems({ detail }: { detail: SessionDetail }) {
  const { corruptLines, corruptLineNumbers, notes } = detail.session.warnings;
  if (corruptLines === 0 && notes.length === 0) return null;
  return (
    <div className="session-notes">
      {corruptLines > 0 && (
        <Notice title={`${damagedLines(corruptLines)} in the log skipped.`}>
          {corruptLines === 1 ? 'Line' : 'Lines'} {corruptLineNumbers.join(', ')}
          {corruptLines > corruptLineNumbers.length ? ' and more' : ''}. Everything else is shown.
        </Notice>
      )}
      {notes.map((n) => (
        <p key={n} className="note">
          {n}
        </p>
      ))}
    </div>
  );
}
