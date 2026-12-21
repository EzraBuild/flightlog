import { existsSync } from 'node:fs';
import { formatCount } from '../core/format.js';
import {
  hooksInstalled,
  installHooks,
  snapshotCounts,
  uninstallHooks,
  type HookPaths,
} from '../node/hooks.js';

export const HOOKS_HELP = `Usage: flightreel hooks <install | uninstall | status>

Show the file changes that shell commands make, not only the ones the agent makes
with its edit tools. Works with Claude Code in git repositories.

  install     Add two hooks for Bash to Claude Code's user settings. Before and
              after each command, the hook records the files of the repository
              as a git tree (your index, stash and branches are not touched) and
              keeps the difference in Flightreel's own folder.
  uninstall   Remove those two hooks again. Other settings stay as they are.
  status      Say whether the hooks are installed.

The settings file is backed up next to itself before every change.`;

type Write = (line: string) => void;

export function hooksCommand(
  argv: string[],
  paths: HookPaths,
  { out = (l: string) => console.log(l), err = (l: string) => console.error(l) } = {},
): number {
  const [action, ...rest] = argv;
  if (!action || action === '-h' || action === '--help' || rest.length > 0) {
    (action ? err : out)(HOOKS_HELP);
    return action && action !== '-h' && action !== '--help' ? 2 : 0;
  }
  try {
    switch (action) {
      case 'install': {
        if (!existsSync(paths.script)) {
          err('flightreel: this copy of Flightreel was built without the hook script.');
          return 1;
        }
        const { changed, backup } = installHooks(paths);
        out(
          changed
            ? `Hooks added to ${paths.settings}.`
            : `The hooks were already in ${paths.settings}.`,
        );
        if (backup) out(`The previous settings are in ${backup}.`);
        out(
          'New Claude Code sessions record what shell commands change. Sessions already running pick it up after a restart.',
        );
        out('Undo with: flightreel hooks uninstall');
        return 0;
      }
      case 'uninstall': {
        const { changed, backup } = uninstallHooks(paths);
        out(
          changed
            ? `Hooks removed from ${paths.settings}.`
            : 'The hooks were not installed. Nothing changed.',
        );
        if (backup) out(`The previous settings are in ${backup}.`);
        out(`Recorded changes stay in ${paths.home}/snapshots. Delete that folder to remove them.`);
        return 0;
      }
      case 'status':
        report(out, paths);
        return 0;
      default:
        err(`flightreel: unknown hooks action "${action}".\n\n${HOOKS_HELP}`);
        return 2;
    }
  } catch (e) {
    err(`flightreel: ${(e as Error).message}`);
    return 1;
  }
}

function report(out: Write, paths: HookPaths): void {
  const installed = hooksInstalled(paths);
  const { sessions, commands } = snapshotCounts(paths.home);
  out(installed ? `Installed in ${paths.settings}.` : 'Not installed.');
  out(
    `${formatCount(commands)} commands with recorded changes in ${formatCount(sessions)} sessions.`,
  );
}
