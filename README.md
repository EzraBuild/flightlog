# Flightreel

See exactly what your AI coding agent did. Flightreel reads the session logs that Claude Code, Codex and Gemini CLI already save on your computer, and turns each session into a timeline you can replay like a video: every prompt, command, diff and error, with tokens and cost. Share a session as one HTML file, with secrets removed.

![A real Claude Code session, replayed in Flightreel](docs/launch/replay.gif)

The GIF is a real Claude Code session, exported with Flightreel. Nothing in it is staged.

## What it does

- **Session list.** Every session on your computer, with date, active time, tokens, estimated cost, lines changed, commands and errors. Filter by project, agent or text, and sort by any column.
- **Timeline.** Prompts, agent messages, thinking, commands with their output, and edits as diffs with code colours. Failures are red, pauses are marked, and each step shows its tokens and cost. Filter to prompts, edits, commands or errors, and search inside the session.
- **Replay.** Play a session back at 1x to 20x. Long pauses are shortened. Files light up in the file tree as the agent touches them, with running +/− counts.
- **Summary.** "Changed 12 files (+340 −90), ran 23 commands (2 failed), 41m 05s, ~$1.20", with the cost per model.
- **Search across sessions.** "When did the agent change auth.ts?" Search changed files, commands, prompts or messages in every session and its subagents, and open the answer at that step. These answer at once from a search index kept next to the list; "Everything" also reads command output and diffs from the logs.
- **Export.** One HTML file that works offline and makes no network requests. Secrets are removed by default, and you see what was removed before you save.
- **Live.** An open session updates while the agent is still working.
- **Subagents.** Their steps sit under the step that started them, and are read when you open them.

## Install

It needs Node.js 22.18 or later, on Windows, macOS or Linux. Run it with one command, no install and no account:

```sh
npx flightreel
```

Or keep it installed: `npm install -g flightreel`, then `flightreel`.

It starts a local server on `127.0.0.1:4747` (or the next free port) and opens your browser with a link that carries a key. The page needs that key, so other accounts on the same computer can't read your sessions. With `--no-open`, open the printed link yourself.

## Use

```text
flightreel                      open the viewer
flightreel --port 5000          on another port
flightreel --no-open            without opening the browser
flightreel export latest        save the newest session as one HTML file
flightreel export <id> -o a.html
flightreel export <id> --no-file-contents   line counts only, no file contents
flightreel export <id> --no-subagents       leave the steps of subagents out
flightreel hooks install        also record what shell commands change (Claude Code)
flightreel hooks uninstall      remove those hooks again
flightreel hooks status
```

`<id>` can be a log file path, a session id or its first characters, or `latest`.

Keys in a session: `j` and `k` (or the arrow keys on a step) move between steps, Enter opens one, `/` searches. In a replay: space plays and pauses, the left and right arrows step, `1` to `5` choose the speed, Escape shows all steps again.

An exported file opens at a step with `#/session/<key>/<step>`, and `#/play` (or `#/play/20` for 20x) starts the replay right away.

## Changes made by shell commands

Agents change files with their edit tools, which the log shows as diffs, but also with shell commands such as `sed`, formatters or code generators, which it does not. `flightreel hooks install` adds two hooks for Bash to Claude Code's user settings (`~/.claude/settings.json`, backed up first). Before and after each command in a git repository, the hook records the files as a git tree, using a copy of the index, so your staged changes, stash and branches are not touched. When the trees differ, the diff is kept in `~/.flightreel/snapshots` and shows up on that command in the timeline, in the file tree and in exports.

It adds a little time to each command, mostly `git add` on the copy of the index. `flightreel hooks uninstall` removes exactly these hooks; other settings stay as they are.

## Privacy

- Everything runs on your computer. The viewer talks only to its own local server, which answers only to `127.0.0.1` and `localhost` and refuses requests from other websites.
- The local server gives sessions only to a browser that has its key, from the link it prints. The key is kept in `~/.flightreel/token`, readable only by you; `FLIGHTREEL_TOKEN` sets another one. Diffs that the hook records are also readable only by you.
- Nothing is uploaded. A session leaves your computer only when you export a file and share it yourself.
- Exports remove keys and tokens of about 50 kinds, private keys, passwords in URLs and headers, values from the project's `.env` files, email addresses, your user name and home folder paths. The export page lists everything it removed before you save.
- Redaction can't find a secret that looks like an ordinary word, and it does not remove names of people or companies. Look through a file before you share it.

## Keep sessions longer

Agents delete old sessions by themselves:

| Agent | Logs | Kept |
|---|---|---|
| Claude Code | `~/.claude/projects` | 30 days. Set `cleanupPeriodDays` in its settings to keep them longer. |
| Codex CLI | `~/.codex/sessions` | Its documentation does not mention deleting sessions. |
| Gemini CLI | `~/.gemini/tmp` | 30 days. Set `general.sessionRetention` in its settings to keep them longer. |

`CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `GEMINI_CLI_HOME` are honoured. `FLIGHTREEL_HOME` moves Flightreel's own cache (default `~/.flightreel`).

## Costs

Costs are estimates at API list prices (see `src/core/pricing.ts` for the date and the sources), worked out per model response, including long-prompt prices, cache writes and fast mode. People on a subscription pay a fixed fee instead. A model without a known price shows "Unknown", never a guess. Claude Code's own recorded total is shown next to the estimate when the log has one.

## Problems and ideas

Open an issue at https://github.com/EzraBuild/flightlog/issues. Leave session content out of it: logs can hold your code, paths and secrets. For a security problem, do not open an issue: see `SECURITY.md`.

## Develop

In the repository, with pnpm:

```sh
pnpm install
pnpm build        # then: node dist/cli.mjs
pnpm dev          # the viewer with hot reload, against a running flightreel
pnpm check        # typecheck, lint, format, unit tests
pnpm e2e          # browser tests (needs pnpm build)
pnpm perf         # list and export budgets (needs pnpm build)
pnpm perf:scroll  # 10,000-step scrolling and replay at 60 fps or more
```

`docs/STATUS.md` says what is done and what is not. `docs/spikes/` has the measurements behind the design.

## Licences

Flightreel is under the MIT licence (`LICENSE`). It ships third-party code and the Geist fonts under their own licences; `dist/THIRD_PARTY_NOTICES.txt` lists them, and every exported file carries the same notices.
