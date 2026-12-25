import { useEffect, useState } from 'react';
import type { ExportPreview } from '../../core/export';
import { formatCount } from '../../core/format';
import { sessionHref } from '../route';
import { AlertIcon, BackIcon } from '../ui/icons';
import { request } from './source';
import './export.css';

interface Choice {
  redact: boolean;
  files: boolean;
  subagents: boolean;
}

type State =
  | { state: 'loading' }
  | { state: 'ready'; preview: ExportPreview }
  | { state: 'error'; message: string };

const query = (c: Choice) =>
  new URLSearchParams({
    redact: c.redact ? '1' : '0',
    files: c.files ? '1' : '0',
    subagents: c.subagents ? '1' : '0',
  }).toString();

const megabytes = (bytes: number) =>
  bytes < 100_000
    ? `${Math.max(1, Math.round(bytes / 1000))} KB`
    : `${(bytes / 1e6).toFixed(1)} MB`;

/** Choose what goes into the file, see what is removed, then save it. */
export function ExportPage({ id }: { id: string }) {
  const [choice, setChoice] = useState<Choice>({ redact: true, files: true, subagents: true });
  const [state, setState] = useState<State>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const params = query(choice);

  useEffect(() => {
    const stop = new AbortController();
    request<ExportPreview>(`/api/sessions/${id}/export?${params}`, stop.signal).then(
      (preview) => setState({ state: 'ready', preview }),
      (err: Error) => {
        if (!stop.signal.aborted) setState({ state: 'error', message: err.message });
      },
    );
    return () => stop.abort();
  }, [id, params, attempt]);

  const change = (part: Partial<Choice>) => {
    setState({ state: 'loading' });
    setChoice({ ...choice, ...part });
  };

  useEffect(() => {
    document.title = 'Export - Flightreel';
    return () => {
      document.title = 'Flightreel';
    };
  }, []);

  return (
    <main className="page export">
      <header className="session-head">
        <div className="head-bar">
          <a className="back label" href={sessionHref(id)}>
            <BackIcon />
            Back to the session
          </a>
        </div>
        <h1>
          Share it as one file. <span className="dim">It opens in any browser, also offline.</span>
        </h1>
      </header>
      <section className="rule export-body" aria-labelledby="export-options">
        <div className="export-options">
          <h2 id="export-options" className="label section-label">
            What goes in
          </h2>
          <Option
            checked={choice.redact}
            onChange={(redact) => change({ redact })}
            title="Remove secrets and personal details"
            text="Keys, tokens, passwords, values from the project's .env files, email addresses, your user name and home folder."
          />
          {!choice.redact && (
            <p className="export-warning" role="alert">
              <AlertIcon />
              The file will contain everything in the log, secrets included. Keep it to yourself.
            </p>
          )}
          <Option
            checked={choice.files}
            onChange={(files) => change({ files })}
            title="Include file contents and diffs"
            text="Without them, the file shows which files changed and how many lines, not what is in them."
          />
          <Option
            checked={choice.subagents}
            onChange={(subagents) => change({ subagents })}
            title="Include subagents"
            text="Their steps can be most of a session. Very large sessions take a while to read in full."
          />
        </div>
        <div className="export-preview" aria-live="polite">
          <h2 className="label section-label">What is removed</h2>
          {state.state === 'loading' && (
            <Waiting
              key={`${params}-${attempt}`}
              redact={choice.redact}
              subagents={choice.subagents}
            />
          )}
          {state.state === 'error' && (
            <div role="alert">
              <p className="bad">Could not make the file. {state.message}</p>
              <button type="button" className="button" onClick={() => setAttempt(attempt + 1)}>
                Try again
              </button>
            </div>
          )}
          {state.state === 'ready' && (
            <Ready id={id} params={params} preview={state.preview} redact={choice.redact} />
          )}
        </div>
      </section>
    </main>
  );
}

/** Very large sessions take a while: show that it is still going, and what makes it faster. */
function Waiting({ redact, subagents }: { redact: boolean; subagents: boolean }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p className="dim" role="status">
      Reading the whole session{redact ? ' and looking for secrets' : ''}.
      {/* Not read out every second: the sentences around it are enough. */}
      {seconds >= 3 && <span aria-hidden="true"> {seconds} s so far.</span>}
      {subagents && seconds >= 5 && ' Leaving out subagents is much faster.'}
    </p>
  );
}

function Option(props: {
  checked: boolean;
  onChange: (on: boolean) => void;
  title: string;
  text: string;
}) {
  return (
    <label className="option">
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      <span>
        <strong>{props.title}</strong>
        <span className="dim">{props.text}</span>
      </span>
    </label>
  );
}

function Ready({
  id,
  params,
  preview: p,
  redact,
}: {
  id: string;
  params: string;
  preview: ExportPreview;
  redact: boolean;
}) {
  const removed = p.findings.reduce((n, f) => n + f.count, 0);
  return (
    <>
      {!redact ? (
        <p className="dim">Nothing. Redaction is off.</p>
      ) : p.findings.length === 0 ? (
        <p className="dim">Nothing found. Look through the file anyway before you share it.</p>
      ) : (
        <>
          <p>
            {formatCount(removed)} {removed === 1 ? 'thing' : 'things'} in{' '}
            {formatCount(p.findings.length)} {p.findings.length === 1 ? 'kind' : 'kinds'}. Each is
            replaced by a marker such as <code>[redacted:github]</code>.
          </p>
          <div className="md-table findings">
            <table>
              <thead>
                <tr>
                  <th scope="col">What</th>
                  <th scope="col">Looks like</th>
                  <th scope="col">Times</th>
                  <th scope="col">First at</th>
                </tr>
              </thead>
              <tbody>
                {p.findings.map((f) => (
                  <tr key={`${f.rule}:${f.masked}`}>
                    <th scope="row">{f.label}</th>
                    <td>
                      <code>{f.masked}</code>
                    </td>
                    <td className="num">{formatCount(f.count)}</td>
                    <td>
                      {f.stepId ? (
                        <a href={sessionHref(id, f.stepId)}>See the step</a>
                      ) : (
                        <span className="dim">Session details</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {redact && (
        <p className="export-note">
          Redaction finds secrets by their shape and by what is around them. A password that looks
          like an ordinary word, or the names of people and companies, stay in. Open the file and
          look before you share it.
        </p>
      )}
      <div className="export-save">
        <a className="button primary" href={`/api/sessions/${id}/export/file?${params}`} download>
          Save HTML file
        </a>
        <span className="dim num">
          {megabytes(p.bytes)}, {formatCount(p.steps)} steps
          {p.subagentsLeftOut > 0 && `, ${formatCount(p.subagentsLeftOut)} subagents left out`}
        </span>
      </div>
    </>
  );
}
