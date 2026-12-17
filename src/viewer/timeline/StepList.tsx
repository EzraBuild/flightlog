import { useVirtualizer } from '@tanstack/react-virtual';
import { memo, useCallback, useRef, useState } from 'react';
import type { FileChange, Step } from '../../core/model';
import { estimateHeight, PREVIEW_LINES } from './estimate';
import './timeline.css';

/** Diff and output lines shown before "Show all". Keeps rows cheap to draw. */
function Lines({ lines, diff, open }: { lines: string[]; diff?: boolean; open: boolean }) {
  const shown = open ? lines : lines.slice(0, PREVIEW_LINES);
  return (
    <pre className="step-code">
      {shown.map((l, i) => (
        <span key={i} data-line={diff ? (l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : '') : ''}>
          {l + '\n'}
        </span>
      ))}
    </pre>
  );
}

const diffLines = (changes: FileChange[]) =>
  changes.flatMap((c) => c.hunks.flatMap((h) => h.lines));

function StepBody({ step, open }: { step: Step; open: boolean }) {
  if (step.kind === 'tool') {
    if (step.changes.length) return <Lines lines={diffLines(step.changes)} diff open={open} />;
    const output = step.output?.text;
    return output ? <Lines lines={output.split('\n')} open={open} /> : null;
  }
  if (step.kind === 'unknown') return <Lines lines={step.preview.text.split('\n')} open={open} />;
  return <p className="step-text">{step.text.text}</p>;
}

const StepRow = memo(function StepRow({
  step,
  open,
  onToggle,
}: {
  step: Step;
  open: boolean;
  onToggle: (id: string) => void;
}) {
  const failed = step.kind === 'tool' && step.status === 'error';
  const title = step.kind === 'tool' ? step.title : step.kind;
  return (
    <article className="step" data-kind={step.kind} data-failed={failed || undefined}>
      <button
        type="button"
        className="step-head"
        aria-expanded={open}
        onClick={() => onToggle(step.id)}
      >
        <span className="step-kind">{step.kind === 'tool' ? step.name : step.kind}</span>
        <span className="step-title">{title}</span>
        {failed && <span className="step-failed">failed</span>}
      </button>
      <StepBody step={step} open={open} />
    </article>
  );
});

/** All steps of a session. Only the rows near the viewport exist in the page. */
export function StepList({ steps }: { steps: Step[] }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((id: string) => {
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);
  const rows = useVirtualizer({
    count: steps.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => estimateHeight(steps[i]!),
    getItemKey: (i) => steps[i]!.id,
    overscan: 6,
  });
  return (
    <div
      ref={scroller}
      className="step-scroller"
      tabIndex={0}
      role="region"
      aria-label="Session steps"
    >
      <div className="step-sizer" style={{ height: rows.getTotalSize() }}>
        {rows.getVirtualItems().map((item) => {
          const step = steps[item.index]!;
          return (
            <div
              key={item.key}
              ref={rows.measureElement}
              data-index={item.index}
              className="step-slot"
              style={{ transform: `translateY(${item.start}px)` }}
            >
              <StepRow step={step} open={open.has(step.id)} onToggle={toggle} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
