import { SessionsPage } from './sessions/SessionsPage';
import { Logo } from './ui/icons';
import { ThemeToggle } from './ui/ThemeToggle';

export function App() {
  return (
    <div className="frame">
      <header className="topbar">
        <span className="brand">
          <Logo />
          Flightreel
        </span>
        <span className="label topbar-note">
          Local only<span className="wide">: nothing leaves this computer</span>
        </span>
        <ThemeToggle />
      </header>
      <SessionsPage />
    </div>
  );
}
