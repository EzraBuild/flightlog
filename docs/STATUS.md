# Status

Last updated: 2026-12-13

## Done
- Competition check: `docs/COMPETITION.md`. Nothing does all of v1; agentvcr, claude-replay and agentsview each cover part of it.
- Private repo `EzraBuild/flightlog`, `v1` milestone with 14 issues in build order. `main` only changes through pull requests.
- CI: typecheck, lint, format, build; unit tests on Linux, macOS and Windows; browser tests on Linux. `scripts/merge`.
- Spike #2, formats: Claude Code, Codex and Gemini CLI parsers. All 88 real local sessions (2.9 GB) parse with zero crashes. See `docs/spikes/formats.md`.

## Not done
- Everything else in the v1 milestone.

## Risks
- Crowded space (see `docs/COMPETITION.md`); Flightlog wins only on the combination and polish.
- Scale: real Claude Code logs on the dev machine total 2.9 GB for 75 sessions (largest 416 MB). Needs a cached index.
- Claude Code deletes transcripts after `cleanupPeriodDays` (default 30 days).
- Gemini CLI parser is tested on fixtures only (no real Gemini logs on the dev machine).
- Opening a 418 MB session takes about 5.6 s; needs a progress indicator.

## Ezra must decide or do
- **npm name:** `flightlog` is taken on npm (hamr0/flightlog). Pick the published name before launch, for example `@ezrabuild/flightlog`. The package stays `private` until then.
