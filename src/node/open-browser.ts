import { spawn } from 'node:child_process';

/** The command that opens an address in the default browser. */
export function browserCommand(url: string, platform = process.platform): [string, string[]] {
  if (platform === 'win32') return ['rundll32', ['url.dll,FileProtocolHandler', url]];
  return [platform === 'darwin' ? 'open' : 'xdg-open', [url]];
}

/** Open the browser. Resolves to false when that did not work. */
export function openBrowser(url: string): Promise<boolean> {
  const [command, args] = browserCommand(url);
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: 'ignore', detached: true });
    child.once('error', () => resolve(false));
    child.once('exit', (code) => resolve(code === 0));
    child.unref();
    // Some openers stay alive with the browser: no news after a while is good news.
    setTimeout(() => resolve(true), 3_000).unref();
  });
}
