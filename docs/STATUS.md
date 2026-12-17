# Status

Last updated: 2026-12-17

## Done
- Competition check: `docs/COMPETITION.md`. Nothing does all of v1; agentvcr, claude-replay and agentsview each cover part of it.
- Private repo `EzraBuild/flightlog`, `v1` milestone with 14 issues in build order. `main` only changes through pull requests.
- CI: typecheck, lint, format, build; unit tests on Linux, macOS and Windows; browser tests on Linux. `scripts/merge`.
- Spike #2, formats: Claude Code, Codex and Gemini CLI parsers. All 103 real local sessions parse with zero crashes, and tool calls, line counts, output tokens and subagents match an independent recount of the raw logs exactly (#17, #19). See `docs/spikes/formats.md`.
- Spike #3, diffs: diffs from Edit/Write/MultiEdit, Claude Code command diffs, Codex apply_patch and Gemini edits. See `docs/spikes/diffs.md`.
- Spike #4, scale: 500 sessions list in 0.9 s the first time and 0.1 to 0.3 s after that. A session with 5.3 GB of subagents opens in 0.2 s. 10,000 steps scroll at over 100 fps on the dev machine. See `docs/spikes/scale.md`.
- Spike #5, redaction: secrets, emails and home folders are removed, with a list of findings for the preview. Checked against gitleaks' own rules on real sessions. See `docs/spikes/redaction.md`.
- **All four risk spikes are done. None of them shows a reason to stop.**

## Not done
- Everything else in the v1 milestone.

## Risks
- Crowded space (see `docs/COMPETITION.md`); Flightreel wins only on the combination and polish.
- Scale: real Claude Code logs on the dev machine total 8.9 GB, most of it subagents. The first full read takes about a minute in the background. Exporting or searching the largest session (5.3 GB) has to read all of it, about 30 s, so the 3 s export budget will not hold there (#10).
- Redaction can't find secrets without a known shape or name. The export needs a preview and a clear warning.
- Claude Code deletes transcripts after `cleanupPeriodDays` (default 30 days).
- Gemini CLI parser is tested on fixtures only (no real Gemini logs on the dev machine).
- File changes made by shell commands in Codex and Gemini are not visible until live mode (git snapshots) lands.

## Ezra must decide or do
- **Name:** the product is now called Flightreel (#25). `flightreel` is free on npm but not reserved, so someone else could take it until the first publish. The package stays `private` until Ezra says to publish.
- **Optional:** buy flightreel.dev ($11.18 a year on 2026-12-17). Not bought.
- **Trademark check** for "Flightreel" has not been done.
