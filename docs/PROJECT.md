# Flightreel: see exactly what your AI agent did

> **Kickoff prompt (paste into Claude Code, opened in this folder):**
> Read CLAUDE.md and PROJECT.md fully. First, check the competition listed in PROJECT.md and write docs/COMPETITION.md. If something already does exactly this well, stop and tell me. Otherwise, set up the private repo and CI as CLAUDE.md says, turn the v1 scope into GitHub issues, and do the risk spikes first. If a spike shows the idea can't work well, stop and tell me. If not, build v1 issue by issue, following every rule. When v1 is done, give me a short report.

## The idea

Coding agents like Claude Code and Codex now work alone for an hour at a time. When you come back, you don't really know what they did.

Flightreel reads the session logs these agents already save on your computer and turns each session into a timeline you can replay like a video:
- every prompt;
- every command it ran, with its output;
- every file it changed, as a diff;
- every error;
- the agent's own explanation of why.

You can share a session as a single HTML file, with secrets removed automatically. It's like a flight recorder, but for AI coding sessions.

## Who it's for and the pain

Developers using coding agents every day, and team leads reviewing agent work. Reviewing a session today means scrolling a terminal. Sharing one with a teammate or on X is practically impossible. When an agent goes wrong, it's hard to see where.

## The hook (one tweet)

"See exactly what your AI agent did. Replay any Claude Code or Codex session like a video, and share it as one file with secrets removed."

The viral loop: people share replays of impressive or funny agent runs.

## Competition (check first and write docs/COMPETITION.md)

These need checking:
- SpecStory
- claude-code-history-viewer
- ccusage
- claude-trace
- opcode (Claudia)
- Claude Code's own `/resume` and transcript view
- Langfuse-style tracing

**Our angle:** replay, real diffs, a shareable single file with secrets removed, and support for several agents.

## v1 scope

1. **`npx flightreel`** opens a local web viewer that lists projects and sessions. For each: date, duration, a title from the first prompt, tokens, estimated cost, files changed, commands run and errors.
2. **Parsers:**
   - Claude Code session logs (JSONL under `~/.claude/projects/`);
   - Codex CLI sessions (`~/.codex/sessions/`);
   - Gemini CLI if feasible.
   Check each tool's current file locations and formats, write parsers against fixtures, and tolerate unknown fields. Show an "unknown event" card instead of crashing.
3. **Session timeline.**
   - Each step is a prompt, an agent message or a tool call (Read, Edit, Write, Bash, web, MCP) with its result.
   - File edits shown as diffs.
   - Command output can be collapsed.
   - Failures in red.
   - Time gaps, plus tokens and cost per step.
   - Filters (edits, commands, errors, prompts) and search.
4. **Replay.** A play button steps through the session like a video, and the file tree lights up as files are touched. Speeds from 1x to 20x.
5. **Summary header,** for example: "Changed 12 files (+340/−90), ran 23 commands (2 failed), 41 min, ~$1.20".
6. **Share.**
   - Export one self-contained HTML file that works offline.
   - Secrets removed automatically: API keys, tokens, private keys and `.env` values (gitleaks-style rules), emails, and home folder paths (`C:\Users\name` becomes `~`).
   - An option to hide file contents and show diff stats only.
   - Preview what was removed before exporting.
7. **Search across sessions,** for example "when did the agent change auth.ts?".
8. **Live mode (optional in v1).** Use Claude Code hooks to update the timeline as the session happens, with optional git snapshots, so changes made by shell commands also appear as diffs.

## Not in v1

Hosted sharing (v1.5: one-click upload to a secret GitHub Gist), team dashboards and editor plugins.

## Stack (suggested; check current docs)

- **CLI:** TypeScript, a Node CLI run with `npx`.
- **Viewer:** Vite with Svelte or React, as a static build served locally.
- **Code display:** Shiki for syntax highlighting, and jsdiff or diff2html for diffs.
- **Export:** vite-plugin-singlefile.
- **Live updates:** chokidar.
- **Parsing:** Zod schemas.
- **Storage:** no database. Read the log files directly, with an optional cache index in `~/.flightreel`.

## Hard parts (spike these first)

1. **Formats:** parse real sessions from Claude Code and Codex accurately, including long sessions and subagents. Check how long logs are kept: Claude Code deletes old sessions after a set period by default. Find the current setting, and show users how to keep sessions longer.
2. **Accurate diffs:** from Edit, Write and multi-edit tool inputs. Changes made through shell commands need git snapshots.
3. **Scale:** a session with 10,000 events must scroll smoothly (virtualised list).
4. **Redaction:** build a test set of fake secrets. Never export unredacted content by default.

## States and edge cases

- No sessions found (explain where they live and the retention setting).
- A corrupted line.
- A format version Flightreel doesn't know yet.
- Huge outputs.
- Binary files.
- Sessions spanning several repos.
- Windows, macOS and Linux path differences.

## Privacy and security

- 100% local. Nothing is uploaded unless you export a file yourself.
- Redaction on by default, with a preview before every export.

## Performance budgets

- Opens in under 2 seconds with 500 sessions.
- 10,000-event sessions scroll at 60fps.
- Export finishes in under 3 seconds.

## Launch kit (drafts only, in docs/launch/)

- A 20-second GIF replaying a real agent session.
- A Show HN post: "Show HN: Flightreel – replay what your AI coding agent did".
- Posts for X and LinkedIn.
- Reddit posts for r/ClaudeAI and r/ChatGPTCoding. Check each subreddit's rules.

## Definition of done

- Opens real Claude Code and Codex sessions on Windows, macOS and Linux.
- Budgets met.
- The exported file works offline.
- The redaction test suite passes.
- Parser fixtures are covered by tests.
- README GIF done and docs/STATUS.md current.

## Suggested v1 issues (in order)

1. Repo, CI, checks and `scripts/merge`.
2. Spike: parse real Claude Code and Codex sessions (fixtures).
3. Spike: reconstructing diffs.
4. Session index and list view.
5. Timeline view (steps, diffs, outputs, filters, search).
6. Replay player and file tree.
7. Summary header with cost estimate.
8. Redaction engine and test set.
9. Single-file HTML export with redaction preview.
10. Search across sessions.
11. Live mode through hooks (optional).
12. Tests.
13. README, landing page and launch kit drafts.
