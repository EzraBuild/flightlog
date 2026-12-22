import './session.css';

/** Shown instead of any page when the server wants the key from the terminal's link. */
export function Locked() {
  return (
    <main className="page session">
      <header className="session-head" role="alert">
        <h1>
          Open Flightreel with its link.{' '}
          <span className="dim">It is in the terminal where Flightreel started.</span>
        </h1>
        <p className="what-next">
          The key in that link keeps other accounts on this computer out of your sessions. Lost it?
          Run <code>npx flightreel</code> again: it opens the link for you.
        </p>
      </header>
    </main>
  );
}
