import { useMemo, type ReactNode } from 'react';
import type { SessionDetail } from '../../core/api';
import { formatCompact, formatCount, formatDuration, formatUsd } from '../../core/format';
import { totalTokens } from '../../core/model';
import { PRICES_DATE, PRICE_PAGES } from '../../core/pricing';
import { costWords, headline, summarize, type Summary } from '../../core/summary';
import './summary.css';

const plural = (n: number, noun: string) => `${formatCount(n)} ${noun}${n === 1 ? '' : 's'}`;

function Stat({ label, children, note }: { label: string; children: ReactNode; note?: ReactNode }) {
  return (
    <div className="stat">
      <dt className="label">{label}</dt>
      <dd>
        {children}
        {note && <span className="stat-note">{note}</span>}
      </dd>
    </div>
  );
}

/** What the session did, in one sentence and a few numbers. */
export function SummaryPanel({ detail }: { detail: SessionDetail }) {
  const s = useMemo(() => summarize(detail.session, detail.agents), [detail]);
  const tokens = totalTokens(s.usage);
  return (
    <section className="summary" aria-label="Summary">
      <p className="headline">
        {headline(s)}
        {s.subagents > 0 && (
          <span className="dim">. Subagents included ({formatCount(s.subagents)}).</span>
        )}
      </p>
      {s.missing > 0 && (
        <p className="summary-wait" role="status">
          {plural(s.missing, 'subagent')} not read yet. The totals grow when they are.
        </p>
      )}
      <dl className="stats">
        <Stat
          label="Active time"
          note={s.wallMs === null ? undefined : `${formatDuration(s.wallMs)} in all`}
        >
          {formatDuration(s.activeMs)}
        </Stat>
        <Stat
          label="Files changed"
          note={
            <>
              <span className="good">+{formatCount(s.added)}</span>{' '}
              <span className="bad">−{formatCount(s.removed)}</span>
            </>
          }
        >
          {formatCount(s.files)}
        </Stat>
        <Stat
          label="Commands"
          note={s.commandsFailed > 0 ? `${formatCount(s.commandsFailed)} failed` : 'none failed'}
        >
          {formatCount(s.commands)}
        </Stat>
        <Stat
          label="Errors"
          note={
            s.declined > 0 ? plural(s.declined, 'declined call') : `in ${plural(s.steps, 'step')}`
          }
        >
          <span className={s.errors > 0 ? 'bad' : undefined}>{formatCount(s.errors)}</span>
        </Stat>
        <Stat label="Tokens" note={`${formatCompact(s.usage.output)} output`}>
          {formatCompact(tokens)}
        </Stat>
        <Stat
          label="Est. cost"
          note={
            s.recordedCostUsd === null
              ? 'At API list prices'
              : `Claude Code recorded ${formatUsd(s.recordedCostUsd)}`
          }
        >
          {costWords(s.usage).replace('cost unknown', 'Unknown').replace(' or more', '+')}
        </Stat>
      </dl>
      {s.models.length > 0 && <CostDetails summary={s} />}
    </section>
  );
}

function CostDetails({ summary: s }: { summary: Summary }) {
  return (
    <details className="cost-details">
      <summary>How the cost is worked out</summary>
      <div className="md-table">
        <table>
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col">Input</th>
              <th scope="col">Cache read</th>
              <th scope="col">Cache write</th>
              <th scope="col">Output</th>
              <th scope="col">Cost</th>
            </tr>
          </thead>
          <tbody>
            {s.models.map(({ model, usage: u }) => (
              <tr key={model}>
                <th scope="row">{model === 'unknown' ? 'Not named in the log' : model}</th>
                <td className="num">{formatCount(u.input)}</td>
                <td className="num">{formatCount(u.cacheRead)}</td>
                <td className="num">{formatCount(u.cacheWrite5m + u.cacheWrite1h)}</td>
                <td className="num">{formatCount(u.output)}</td>
                <td className="num">
                  {u.unpriced > 0 && u.costUsd === 0 ? 'No price known' : formatUsd(u.costUsd)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Each model response is priced with the API list prices read on {PRICES_DATE} (
        {PRICE_PAGES.map((p, i) => (
          <span key={p.url}>
            {i > 0 && ', '}
            <a href={p.url} target="_blank" rel="noreferrer noopener">
              {p.name}
            </a>
          </span>
        ))}
        ), with long prompts, cache writes and fast mode as the log records them. A model without a
        known price is not guessed. People on a subscription pay a fixed fee instead.
        {s.recordedCostUsd !== null &&
          ' Claude Code also writes its own total into the log. It includes requests that the log does not show, but starts again from zero when a session is resumed.'}
      </p>
    </details>
  );
}
