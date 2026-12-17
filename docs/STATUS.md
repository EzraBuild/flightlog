# Status

Last updated: 2026-12-17

## Done
- Competition check: `docs/COMPETITION.md`. Nothing does all of v1; agentvcr, claude-replay and agentsview each cover part of it.
- Private repo `EzraBuild/flightlog`, `v1` milestone with 14 issues in build order. `main` only changes through pull requests.
- CI: typecheck, lint, format, build; unit tests on Linux, macOS and Windows; browser tests on Linux. `scripts/merge`.
- Spike #2, formats: Claude Code, Codex and Gemini CLI parsers. All 103 real local sessions parse with zero crashes, and tool calls, line counts and subagents match an independent recount of the raw logs (#17). See `docs/spikes/formats.md`.
- Spike #3, diffs: diffs from Edit/Write/MultiEdit, Claude Code command diffs, Codex apply_patch and Gemini edits. See `docs/spikes/diffs.md`.

## Not done
- Everything else in the v1 milestone.

## Risks
- **Known bug #19:** tokens from responses that only contain hidden thinking are dropped (0.2% overall, but about half in one session). Next to fix.
- Crowded space (see `docs/COMPETITION.md`); Flightlog wins only on the combination and polish.
- Scale: real Claude Code logs on the dev machine total 8.9 GB, most of it subagents. One session has 5.3 GB and takes about 30 s to read in full. Needs a cached index, worker threads and loading on demand (#4).
- Claude Code deletes transcripts after `cleanupPeriodDays` (default 30 days).
- Gemini CLI parser is tested on fixtures only (no real Gemini logs on the dev machine).
- File changes made by shell commands in Codex and Gemini are not visible until live mode (git snapshots) lands.

## Ezra must decide or do
- **npm name:** `flightlog` is taken on npm (hamr0/flightlog). Pick the published name before launch, for example `@ezrabuild/flightlog`. The package stays `private` until then.
