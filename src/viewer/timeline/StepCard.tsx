import { memo, useContext, useMemo, type CSSProperties, type ReactNode } from 'react';
import type { AgentInfo } from '../../core/api';
import { commandOf, labelOf, titleOf } from '../../core/describe';
import {
  formatClock,
  formatCompact,
  formatCount,
  formatDay,
  formatDuration,
  formatStepTime,
  formatUsd,
} from '../../core/format';
import {
  totalTokens,
  type Clipped,
  type DeclinedBy,
  type FileChange,
  type Step,
  type ToolStep,
} from '../../core/model';
import { usageTotal } from '../../core/stats';
import { findPattern, outputLines } from '../../core/text';
import { Diff, diffLines, Lines } from '../code/Lines';
import { Mark, QueryContext } from '../code/Mark';
import { ExpandIcon } from '../ui/icons';
import { DIFF_PREVIEW, OUTPUT_PREVIEW, PAGE_LINES, TEXT_PREVIEW } from './estimate';
import { Markdown } from './Markdown';
import { previewWindow, type Row, type Run, type Window } from './rows';

/** How much of a step is shown: 0 is the preview, and each level adds a page of lines. */
export type Level = number;

export interface StepActions {
  setLevel: (id: string, level: Level) => void;
  toggleRun: (step: ToolStep) => void;
  hrefOf: (id: string) => string;
}

const plural = (n: number, noun: string) => `${formatCount(n)} ${noun}${n === 1 ? '' : 's'}`;

const isLong = ({ text }: Clipped): boolean =>
  text.length > TEXT_PREVIEW.chars ||
  text.split('\n', TEXT_PREVIEW.lines + 1).length > TEXT_PREVIEW.lines;

const shorten = (text: string): string => {
  const cut = text.slice(0, TEXT_PREVIEW.chars).split('\n').slice(0, TEXT_PREVIEW.lines);
  return cut.join('\n').trimEnd();
};

/** Tools whose result is worth seeing without opening the step: it says why it failed or did not run. */
const showsOutput = (s: ToolStep): boolean =>
  s.category === 'bash' || s.status === 'error' || s.status === 'declined';

/** The lines of one part of a step that are on screen now. */
function useWindow(lines: string[], size: number, level: Level, fromEnd = false): Window {
  const query = useContext(QueryContext);
  return useMemo(
    () =>
      level === 0
        ? previewWindow(lines, size, findPattern(query), fromEnd)
        : { start: 0, end: Math.min(lines.length, PAGE_LINES * level) },
    [lines, size, level, fromEnd, query],
  );
}

interface MoreProps {
  step: Step;
  level: Level;
  total: number;
  shown: number;
  actions: StepActions;
}

function More({ step, level, total, shown, actions }: MoreProps) {
  if (shown >= total) return null;
  const all = level === 0 && total <= PAGE_LINES;
  return (
    <button type="button" className="more" onClick={() => actions.setLevel(step.id, level + 1)}>
      {all
        ? `Show all ${formatCount(total)} lines`
        : `Show more (${formatCount(shown)} of ${formatCount(total)} lines)`}
    </button>
  );
}

const Cut = ({ clipped }: { clipped: Clipped }) =>
  clipped.fullLength === undefined ? null : (
    <p className="cut">
      Cut here. The log has {formatCompact(clipped.fullLength)} characters, this shows the first{' '}
      {formatCompact(clipped.text.length)}.
    </p>
  );

interface PartProps {
  step: ToolStep;
  level: Level;
  actions: StepActions;
}

const OP_NOTE = { create: 'New file', delete: 'Deleted', rename: 'Renamed', modify: '' } as const;

/** One changed file that the title of the step already names. */
const isSingle = (s: ToolStep): boolean => s.changes.length === 1 && s.category !== 'bash';

function Change({
  change: c,
  named,
  step,
  level,
  actions,
}: PartProps & { change: FileChange; named: boolean }) {
  const lines = useMemo(() => diffLines(c), [c]);
  const texts = useMemo(() => lines.map((l) => l.text), [lines]);
  const { start, end } = useWindow(texts, DIFF_PREVIEW, level);
  const note =
    c.op === 'rename' && c.oldPath ? `Renamed from ${c.oldPath}` : named ? OP_NOTE[c.op] : '';
  return (
    <div className="part">
      {(named || note) && (
        <p className="part-head">
          {named && (
            <span className="path">
              <Mark text={c.path} />
            </span>
          )}
          {note && <span className="label">{note}</span>}
          {named && <Counts added={c.added} removed={c.removed} approx={c.approx} />}
        </p>
      )}
      {lines.length > 0 && <Diff path={c.path} lines={lines.slice(start, end)} />}
      <More step={step} level={level} total={lines.length} shown={end - start} actions={actions} />
      {c.hidden && <p className="cut">The contents of this file are left out of this export.</p>}
      {c.statsOnly && (
        <p className="cut">
          {c.approx ? 'This file is too large to compare line by line.' : 'A binary file.'}
        </p>
      )}
      {c.truncated && end === lines.length && (
        <p className="cut">
          Cut here. The whole change is +{formatCount(c.added)} and −{formatCount(c.removed)} lines.
        </p>
      )}
    </div>
  );
}

function Output({ step, level, actions, label }: PartProps & { label?: string }) {
  const text = step.output?.text ?? '';
  const lines = useMemo(() => outputLines(text), [text]);
  // The result of a command, or what went wrong, is usually at the end.
  const { start, end } = useWindow(lines, OUTPUT_PREVIEW, level, true);
  if (!text.trim()) return level > 0 ? <p className="cut">No output.</p> : null;
  const more = (
    <More step={step} level={level} total={lines.length} shown={end - start} actions={actions} />
  );
  return (
    <div className="part">
      {label && <p className="label part-label">{label}</p>}
      {start > 0 && more}
      {/* Why a call did not run is a sentence or two, not terminal output. */}
      <Lines lines={lines.slice(start, end)} wrap={step.status === 'declined'} />
      {start === 0 && more}
      {end === lines.length && <Cut clipped={step.output!} />}
    </div>
  );
}

function Input({ step, level, actions }: PartProps) {
  const text = step.category === 'bash' ? commandOf(step) : step.input.text;
  const lines = useMemo(() => text.split('\n'), [text]);
  const { start, end } = useWindow(lines, OUTPUT_PREVIEW, level);
  if (!text.trim()) return null;
  const bash = step.category === 'bash';
  return (
    <div className="part">
      {!bash && <p className="label part-label">Input</p>}
      <Lines
        lines={lines.slice(start, end)}
        lang={bash ? 'shellscript' : text.startsWith('{') ? 'json' : null}
      />
      <More step={step} level={level} total={lines.length} shown={end - start} actions={actions} />
      <Cut clipped={step.input} />
    </div>
  );
}

function ToolBody(props: PartProps) {
  const { step, level } = props;
  if (step.changes.length > 0) {
    const named = !isSingle(step);
    return (
      <>
        {step.category === 'bash' && level > 0 && <Input {...props} />}
        {step.changes.map((c, i) => (
          <Change key={i} change={c} named={named} {...props} />
        ))}
        {(step.status === 'error' || (step.category === 'bash' && level > 0)) && (
          <Output {...props} />
        )}
      </>
    );
  }
  if (step.category === 'bash') {
    const long = commandOf(step) !== step.title;
    return (
      <>
        {long && <Input {...props} />}
        <Output {...props} />
      </>
    );
  }
  if (level > 0) {
    return (
      <>
        <Input {...props} />
        <Output {...props} label="Result" />
      </>
    );
  }
  return showsOutput(step) ? <Output {...props} /> : null;
}

function Body({ step, level, actions }: { step: Step; level: Level; actions: StepActions }) {
  if (step.kind === 'tool') return <ToolBody step={step} level={level} actions={actions} />;
  if (step.kind === 'prompt' || step.kind === 'message') {
    const { text } = step.text;
    const short = level === 0 && isLong(step.text);
    const shown = short ? shorten(text) : text;
    return (
      <div className="part">
        {step.kind === 'message' ? (
          <Markdown text={shown} />
        ) : (
          <p className="prompt-text">
            <Mark text={shown.trim() || 'Empty prompt'} />
          </p>
        )}
        {step.kind === 'prompt' && step.images > 0 && (
          <p className="cut">{plural(step.images, 'image')} attached. Images are not shown.</p>
        )}
        {short && (
          <button type="button" className="more" onClick={() => actions.setLevel(step.id, 1)}>
            Show all of it
          </button>
        )}
        {!short && <Cut clipped={step.text} />}
      </div>
    );
  }
  if (level === 0) return null;
  const clipped = step.kind === 'unknown' ? step.preview : step.text;
  return (
    <div className="part">
      {step.kind === 'unknown' && (
        <p className="cut">
          Flightreel does not know this kind of record yet. This is what the log says.
        </p>
      )}
      {step.kind === 'thinking' ? (
        <Markdown text={clipped.text} />
      ) : (
        <Lines lines={clipped.text.split('\n')} />
      )}
      <Cut clipped={clipped} />
    </div>
  );
}

/** Is there anything to see that the preview does not show? */
function canOpen(step: Step): boolean {
  switch (step.kind) {
    case 'prompt':
    case 'message':
      return isLong(step.text);
    case 'thinking':
      return !step.hidden && step.text.text.trim() !== '';
    case 'system':
      return step.text.text.trim().length > titleOf(step).length;
    case 'unknown':
      return true;
    case 'tool':
      if (step.changes.length > 0) {
        return (
          step.category === 'bash' ||
          step.changes.some(
            (c) => c.hunks.reduce((n, h) => n + h.lines.length + 1, -1) > DIFF_PREVIEW,
          )
        );
      }
      if (step.category === 'bash') {
        return (
          outputLines(step.output?.text ?? '').length > OUTPUT_PREVIEW ||
          commandOf(step).split('\n').length > OUTPUT_PREVIEW
        );
      }
      return step.input.text.trim() !== '' || (step.output?.text ?? '').trim() !== '';
  }
}

function Counts({ added, removed, approx }: { added: number; removed: number; approx?: boolean }) {
  return (
    <span className="num counts" title={approx ? 'An estimate' : undefined}>
      {approx && 'about '}
      <span className="good">+{formatCount(added)}</span>{' '}
      <span className="bad">−{formatCount(removed)}</span>
    </span>
  );
}

const STATUS: Partial<Record<ToolStep['status'], string>> = {
  interrupted: 'No result',
  pending: 'Running',
};

/** Why a call never ran: the badge, and a sentence for its tooltip. */
const DECLINED: Record<DeclinedBy, [string, string]> = {
  person: ['Declined', 'The person said no, so this call did not run.'],
  'auto-mode': ['Blocked by auto mode', 'Auto mode blocked this call, so it did not run.'],
  'auto-mode-unavailable': ['Not run', 'Auto mode could not check this call, so it did not run.'],
  rule: ['Denied by a rule', 'A permission rule denied this call, so it did not run.'],
  other: ['Not run', 'This call did not run.'],
};

function Facts({ step }: { step: Step }) {
  const { usage } = step;
  const tokens = usage ? totalTokens(usage) : 0;
  return (
    <span className="facts num">
      {step.kind === 'tool' && step.changes.length > 0 && (
        <Counts
          added={step.changes.reduce((n, c) => n + c.added, 0)}
          removed={step.changes.reduce((n, c) => n + c.removed, 0)}
          approx={step.changes.some((c) => c.approx)}
        />
      )}
      {step.kind === 'tool' && step.durationMs !== undefined && step.durationMs >= 100 && (
        <span title="How long it ran">{formatStepTime(step.durationMs)}</span>
      )}
      {usage && tokens > 0 && (
        <span
          className="cost"
          title={`The model response that starts here: ${formatCount(tokens)} tokens, ${formatCount(usage.cacheRead)} of them from cache, ${formatCount(usage.output)} written${step.model ? `. ${step.model}` : ''}`}
        >
          {formatCompact(tokens)} tok
          <span className="usd">
            {usage.unpriced > 0 && usage.costUsd === 0 ? 'no price' : formatUsd(usage.costUsd)}
          </span>
        </span>
      )}
    </span>
  );
}

function Badge({ step }: { step: Step }): ReactNode {
  if (step.kind !== 'tool') return null;
  if (step.status === 'error') {
    const code = step.exitCode;
    return <span className="label badge bad">{code ? `Failed, exit ${code}` : 'Failed'}</span>;
  }
  if (step.status === 'declined') {
    const [text, why] = DECLINED[step.declinedBy ?? 'other'];
    return (
      <span className="label badge" title={why}>
        {text}
      </span>
    );
  }
  const text = STATUS[step.status] ?? (isSingle(step) ? OP_NOTE[step.changes[0]!.op] : '');
  return text ? <span className="label badge">{text}</span> : null;
}

interface SubagentProps {
  step: ToolStep;
  open: boolean;
  run: Run | undefined;
  info: AgentInfo | undefined;
  onToggle: (step: ToolStep) => void;
}

/** The steps of a subagent open under the step that started it. */
function Subagent({ step, open, run, info, onToggle }: SubagentProps) {
  const sub = step.subagent!;
  const { stats } = info ?? {};
  const facts = useMemo(() => {
    const count = stats?.steps ?? (sub.unloaded ? null : sub.steps.length);
    const out = [count === null ? 'Subagent' : plural(count, 'step')];
    if (!stats) return out;
    const files = Object.keys(stats.files).length;
    if (files) out.push(`${plural(files, 'file')} changed`);
    if (stats.errors) out.push(plural(stats.errors, 'error'));
    const { costUsd } = usageTotal(stats);
    if (costUsd > 0) out.push(formatUsd(costUsd));
    return out;
  }, [stats, sub]);
  return (
    <div className="part subagent">
      <button type="button" className="run" aria-expanded={open} onClick={() => onToggle(step)}>
        <ExpandIcon open={open} />
        {open ? 'Hide its steps' : 'Show its steps'}
      </button>
      <span className="dim">
        {sub.agentType && `${sub.agentType}: `}
        {facts.join(', ')}
      </span>
      {open && run?.state === 'loading' && (
        <span className="dim" role="status">
          Reading its log
        </span>
      )}
      {open && run?.state === 'error' && (
        <span className="bad" role="alert">
          Could not read its log. {run.message}
        </span>
      )}
      {sub.link === 'unmatched' && (
        <span className="dim">No tool call in the log names it. Placed by its start time.</span>
      )}
    </div>
  );
}

export interface StepCardProps {
  row: Row;
  position: number;
  total: number;
  level: Level;
  current: boolean;
  /** It just happened in the replay. */
  arriving: boolean;
  /** The one step that Tab goes to. The arrow keys reach the others. */
  reachable: boolean;
  runOpen: boolean;
  run: Run | undefined;
  info: AgentInfo | undefined;
  actions: StepActions;
}

export const StepCard = memo(function StepCard(props: StepCardProps) {
  const { row, position, total, level, current, actions } = props;
  const { step, depth, pauseMs } = row;
  const failed =
    (step.kind === 'tool' && step.status === 'error') ||
    (step.kind === 'system' && step.level === 'error') ||
    undefined;
  const openable = useMemo(() => canOpen(step), [step]);
  // What a subagent is asked to do comes from the agent, not from the user.
  const label = step.kind === 'prompt' && depth > 0 ? 'Task' : labelOf(step);
  // Prompts and messages show their text below, so a title would repeat it.
  const title = step.kind === 'prompt' || step.kind === 'message' ? '' : titleOf(step);
  const head = (
    <>
      <span className="label kind">{label}</span>
      <span className="step-title">
        <Mark text={title} />
      </span>
      <Badge step={step} />
      <Facts step={step} />
      <span className="expand">{openable && <ExpandIcon open={level > 0} />}</span>
    </>
  );
  return (
    <>
      {pauseMs > 0 && (
        <p className="pause label">
          <span>{formatDuration(pauseMs)} later</span>
        </p>
      )}
      <article
        className="step"
        data-kind={step.kind === 'tool' ? step.category : step.kind}
        data-failed={failed}
        data-current={current || undefined}
        data-arriving={props.arriving || undefined}
        data-depth={depth || undefined}
        style={depth ? ({ '--depth': depth } as CSSProperties) : undefined}
        tabIndex={props.reachable ? 0 : -1}
        aria-posinset={position}
        aria-setsize={total}
        aria-label={`${label}${title ? `: ${title}` : ''}`}
      >
        {step.ts === null ? (
          <span className="time num" />
        ) : (
          <a
            className="time num"
            href={actions.hrefOf(step.id)}
            title={`${formatDay(step.ts)}, ${formatClock(step.ts)}. Link to this step`}
          >
            {formatClock(step.ts)}
          </a>
        )}
        <div className="step-main">
          {openable ? (
            <button
              type="button"
              className="step-head"
              aria-expanded={level > 0}
              onClick={() => actions.setLevel(step.id, level > 0 ? 0 : 1)}
            >
              {head}
            </button>
          ) : (
            <div className="step-head">{head}</div>
          )}
          <Body step={step} level={level} actions={actions} />
          {step.kind === 'tool' && step.subagent && (
            <Subagent
              step={step}
              open={props.runOpen}
              run={props.run}
              info={props.info}
              onToggle={actions.toggleRun}
            />
          )}
        </div>
      </article>
    </>
  );
});
