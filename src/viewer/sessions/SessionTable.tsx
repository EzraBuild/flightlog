import { memo, type ReactNode } from 'react';
import type { RowTotals, SessionRow } from '../../core/api';
import {
  formatCompact,
  formatCount,
  formatDay,
  formatDuration,
  formatTime,
  formatUsd,
} from '../../core/format';
import { AGENT_LABEL } from '../../core/model';
import { sessionHref } from '../route';
import { AlertIcon, SortIcon } from '../ui/icons';
import { SORTS, projectId, type SortKey, type View } from './view';

const COLUMNS: { key: SortKey; className?: string }[] = [
  { key: 'title' },
  { key: 'date', className: 'w-date' },
  { key: 'active', className: 'w-active' },
  { key: 'tokens' },
  { key: 'cost', className: 'w-cost' },
  { key: 'lines', className: 'w-lines' },
  { key: 'commands' },
  { key: 'errors' },
];

const when = (ts: number) => `${formatDay(ts)}, ${formatTime(ts)}`;

/** Cost as text, with a note when the price of a model is not known. */
export function costText(costUsd: number, unpriced: number): { text: string; note?: string } {
  if (unpriced === 0) return { text: formatUsd(costUsd) };
  const note = `No list price known for ${formatCount(unpriced)} of the tokens`;
  return costUsd === 0 ? { text: 'Unknown', note } : { text: `${formatUsd(costUsd)}+`, note };
}

function Cost({ totals }: { totals: RowTotals }) {
  const { text, note } = costText(totals.costUsd, totals.unpriced);
  return (
    <span title={note} className={text === 'Unknown' ? 'dim' : undefined}>
      {text}
      {note && <span className="sr-only">. {note}.</span>}
    </span>
  );
}

function Changes({ totals: t }: { totals: RowTotals }) {
  if (t.files === 0) return <span className="dim">None</span>;
  return (
    <>
      <span className="good">+{formatCompact(t.added)}</span>{' '}
      <span className="bad">−{formatCompact(t.removed)}</span>
      <span className="second">
        {formatCount(t.files)} {t.files === 1 ? 'file' : 'files'}
      </span>
    </>
  );
}

function Trouble({ row }: { row: SessionRow }) {
  if (row.state !== 'error' && row.corruptLines === 0) return null;
  const lines = `${formatCount(row.corruptLines)} damaged ${row.corruptLines === 1 ? 'line' : 'lines'}`;
  return (
    <span className="trouble">
      <AlertIcon />
      <span>
        {row.state === 'error'
          ? `Could not read this session. ${row.error ?? ''}`
          : `${lines} in the log skipped`}
      </span>
    </span>
  );
}

const Row = memo(function Row({ row, project }: { row: SessionRow; project: string }) {
  const { totals } = row;
  const cell = (key: SortKey, show: (t: RowTotals) => ReactNode) => (
    <td role="cell" className={row.state === 'stale' ? 'num stale' : 'num'} data-label={SORTS[key]}>
      {totals ? (
        show(totals)
      ) : row.state === 'error' ? (
        <span className="dim">
          <span aria-hidden="true">–</span>
          <span className="sr-only">Not available</span>
        </span>
      ) : (
        <span className="pending">
          <span className="sr-only">Still reading</span>
        </span>
      )}
    </td>
  );
  return (
    <tr role="row">
      <td role="cell">
        <a className="title" href={sessionHref(row.key)} title={row.title}>
          {row.title || 'Untitled session'}
        </a>
        <span className="sub">
          <span>{project}</span>
          {row.branch && <span>{row.branch}</span>}
          <span>{AGENT_LABEL[row.agent]}</span>
        </span>
        <Trouble row={row} />
      </td>
      <td role="cell" className="num" data-label={SORTS.date}>
        {row.endedAt === null ? (
          <span className="dim">Unknown</span>
        ) : (
          <span title={row.startedAt === null ? undefined : `Started ${when(row.startedAt)}`}>
            {formatDay(row.endedAt)}
            <span className="second">{formatTime(row.endedAt)}</span>
          </span>
        )}
      </td>
      {cell('active', (t) => formatDuration(t.activeMs))}
      {cell('tokens', (t) => formatCompact(t.tokens))}
      {cell('cost', (t) => (
        <Cost totals={t} />
      ))}
      {cell('lines', (t) => (
        <Changes totals={t} />
      ))}
      {cell('commands', (t) => (
        <>
          {formatCount(t.commands)}
          {t.commandsFailed > 0 && (
            <span className="second">{formatCount(t.commandsFailed)} failed</span>
          )}
        </>
      ))}
      {cell('errors', (t) => (
        <span className={t.errors > 0 ? 'bad' : 'dim'}>{formatCount(t.errors)}</span>
      ))}
    </tr>
  );
});

interface TableProps {
  rows: SessionRow[];
  projectNames: Map<string, string>;
  view: View;
  onSort: (key: SortKey) => void;
}

export function SessionTable({ rows, projectNames, view, onSort }: TableProps) {
  // Roles are spelled out because the narrow layout changes `display`, which drops them.
  return (
    <table role="table" className="sessions">
      <caption className="sr-only">Sessions</caption>
      <thead role="rowgroup">
        <tr role="row">
          {COLUMNS.map(({ key, className }) => {
            const active = view.sort === key;
            return (
              <th
                key={key}
                role="columnheader"
                scope="col"
                className={className}
                aria-sort={active ? (view.desc ? 'descending' : 'ascending') : undefined}
              >
                <button type="button" className="sort label" onClick={() => onSort(key)}>
                  {key === 'title' ? 'Session' : SORTS[key]}
                  {active && <SortIcon desc={view.desc} />}
                </button>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody role="rowgroup">
        {rows.map((row) => (
          <Row key={row.key} row={row} project={projectNames.get(projectId(row)) ?? ''} />
        ))}
      </tbody>
    </table>
  );
}
