# Spike: accurate diffs

Issue #3. Date: 2026-12-13.

## Result

Every recorded file change becomes a diff, and each change keeps its source so the UI can be honest about it:

| Agent | Tool | Source | Line numbers |
|---|---|---|---|
| Claude Code | Edit, MultiEdit, Write (overwrite) | `structuredPatch` recorded by Claude Code (`patch`) | yes |
| Claude Code | Write (new file) | the written content (`computed`) | yes |
| Claude Code | Edit without a recorded patch (older versions) | original file + replacement, diffed with jsdiff (`computed`) | yes |
| Claude Code | Edit with neither | old/new snippets (`computed`) | no |
| Claude Code | Bash, PowerShell | `bashEditDiff` recorded by Claude Code (`reported`); files listed without hunks are stats only | yes |
| Codex | apply_patch (add, update, delete, move) | the patch itself (`patch`) | no (the format has none) |
| Gemini CLI | replace, write_file | original + new content in the result (`computed`), else its unified diff | yes |

Failed or interrupted edits record no change. Commands that failed can still have changed files, so their `bashEditDiff` is kept.

Limits that keep memory and time bounded:
- Binary content (NUL bytes): stats only.
- Inputs over 4 MB, or diffs that take over 1.5 s: stats only, marked approximate.
- Over 3,000 diff lines per change: the rest of the hunks are dropped, counts stay exact (`truncated`).
- CRLF and LF compare equal; `\r` is stripped from displayed lines.

## Checked against Claude Code's own totals

Claude Code stores `totalLinesAdded` / `totalLinesRemoved` in its `cost-state` record. We compared it with a direct count of every recorded patch in the raw logs (main session and all subagent transcripts), for the 30 real sessions under 60 MB that have one:

| Result | Sessions |
|---|---|
| Added and removed match exactly, counting lines like git does | 12 |
| Match exactly if a new file's trailing newline counts as one more line | 6 |
| Don't match | 12 (10 recorded lower than the log, 2 higher) |

- Claude Code uses both counting conventions. We count like git.
- We don't know why 12 differ. A counter that restarts when a session is resumed would explain the low ones, but we have not verified that. One session records 18,213 added lines where the log holds 5,787. So `cost-state` line totals are a sanity check, not a source: Flightlog shows its own counts.

**This check found a bug:** Flightlog attaches only subagents started directly by the main session, so nested ones are missing from its totals. In one session the raw log holds 177,272 added lines and Flightlog reports 29,979. The diffs shown are correct; the set of transcripts is incomplete. Tracked in #17, not fixed yet.

Run the comparison: `FLIGHTLOG_LOCAL=1 FLIGHTLOG_REPORT=report.json pnpm vitest run tests/local/diff-accuracy.test.ts`.

## Not covered (and the plan)

- **Shell commands in Codex and Gemini** (`sed -i`, code generators, `npm install`) change files without a recorded diff. Claude Code records these (`bashEditDiff`), the others don't. Live mode (#12) will take git snapshots to fill this gap; until then the timeline shows the command and its output, and the summary says file changes come from edit tools and recorded command diffs only.
- **Codex apply_patch** has no line numbers. The diff view hides the gutter for those changes.
