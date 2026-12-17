# Competition

Checked 2026-12-13 from READMEs, docs, npm and the GitHub API. None of these tools was installed or run, so "well" (quality) is not verified for any of them. Star counts and dates are from the GitHub API on that day.

## Verdict

No single product does all of Flightreel v1. The space is crowded, though, and the gap is a combination of features, not one missing feature.

- **agentvcr** (`npx agentvcr-cli`, 3 stars, created 2026-10) is closest to the pitch: replay (1x to 8x), real diffs, one offline HTML file, broad masking (keys, emails, home path, `.env` values), Claude Code + Codex + 7 more agents, secret-gist sharing and a GitHub Action. It lacks dollar cost, cross-session search, a local browsing UI with per-session stats, a file tree that lights up during replay, a preview of exactly what was masked (it shows a count), and speeds above 8x.
- **claude-replay** (862 stars) is the most adopted replay tool: playback (0.5x to 5x), diffs, a file activity sidebar, single HTML, auto-redaction and a local editor. It lacks tokens and cost, cross-session search, a summary header, a redaction preview and automatic masking of home paths, emails and `.env` values. No feature release since 2026-08-29.
- **agentsview** (6.7k stars, very active) covers browsing, full-text search, cost dashboards and a masked standalone HTML export for 50+ agents. It has no replay. It is the biggest threat if it adds playback.

**Where Flightreel can win:** replay plus per-step tokens and cost, a summary header, a file tree that lights up, cross-session search ("when did the agent change auth.ts?"), and a redaction preview before every export, in one `npx` command. Polish and accuracy on long real sessions (10,000 events, subagents) matter more than any single feature.

**Name:** the product started as "Flightlog", but the npm name `flightlog` is taken (hamr0/flightlog, v0.6.4, 2026-10-23, "A flight recorder for your app"), so `npx flightlog` would run that package. It is now **Flightreel**. `flightreel` was free on npm and flightreel.dev was unregistered on 2026-12-17; GitHub had one empty repo with the name. Trademarks are not checked. Avoided because similar projects already use them: sessionreel, agentdashcam, runreel.

## Feature grid

List = local session list with stats. Diffs = real diffs of edits. HTML = single offline HTML file. Redact = automatic secret redaction. Search = across sessions. Cost = tokens and dollar cost. Y = yes, P = partial, N = no, ? = not documented.

| Product | List | Timeline | Diffs | Replay | HTML | Redact | Search | Cost | CC + Codex |
|---|---|---|---|---|---|---|---|---|---|
| SpecStory | P | N | N | N | N (Markdown) | Y | Y | N | Y |
| Omnilogue (was claude-code-history-viewer) | P | N | ? | N | N | N | Y | Y | Y |
| ccusage | P (numbers only) | N | N | N | N | N | N | Y | Y |
| claude-trace | P | N | N | N | Y | N | P | P (tokens) | N |
| opcode (was Claudia) | Y | P | P | N | N | N | P | Y | N |
| Claude Code built-ins | P | N | P | N | N | N | ? | P | N |
| Langfuse | Y | Y | N | N | N | ? | P | Y | Y |
| LangSmith | Y | Y | N | N | N | Y | P | Y | Y |
| Arize Phoenix | Y | Y | N | N | N | P | P | Y | Y |
| Helicone | P | N | N | N | N | N | P | Y | N |
| claude-replay | P | P | Y | Y (0.5-5x) | Y | Y (partial) | N | N | Y |
| agentvcr | P (CLI list) | Y | Y | Y (1-8x) | Y | Y (broad) | N | P (tokens) | Y |
| agentsview | Y | P | P | N | Y | Y | Y | Y | Y |
| agent-session-insights | N | Y | ? | P (step only) | P | P | N | Y | Y |
| claude-code-log | Y | Y | ? | N | P | N | Y | P (tokens) | P (Codex beta) |
| **Flightreel v1 (target)** | Y | Y | Y | Y (1-20x) | Y | Y + preview | Y | Y (per step) | Y |

## The listed products

**SpecStory.** CLI and extensions that save agent sessions as Markdown in `.specstory/history/`, with optional cloud sync. v2.17.0 (2026-11-06), about 1.4k stars. Supports Claude Code, Codex, Gemini CLI, Cursor, Copilot and more. Has cross-project search and on-by-default secret redaction. No visual replay, diffs, HTML share or cost. https://github.com/specstoryai/getspecstory

**claude-code-history-viewer, now Omnilogue.** Desktop app plus an optional self-hosted web UI. v2.2.5 (2026-12-02), about 2.4k stars, about 33 agents. Browse, search across sessions, tokens and estimated cost. No export, share, redaction or replay. https://github.com/jhlee0409/omnilogue

**ccusage.** Token and cost reports (daily, monthly, per session, 5-hour blocks, statusline). v20.1.3 (2026-12-09), about 19.9k stars, 20 agents. Numbers only: no content, diffs, replay or share. Useful as a reference for pricing logic. https://github.com/ccusage/ccusage

**claude-trace** (badlogic/lemmy). Wraps Claude Code and records API traffic into a self-contained HTML file. Records new sessions only; it does not read existing logs. Last release 2025-08-13, and open issues say it breaks on native-binary Claude Code installs. Claude Code only, no redaction, diffs or replay. https://github.com/badlogic/lemmy/tree/main/apps/claude-trace

**opcode (formerly Claudia).** Tauri desktop GUI for Claude Code: sessions, agents, usage and cost dashboard, checkpoint timeline with a diff viewer. About 22.5k stars, last release v0.2.0 (2025-08-31). Claude Code only, no replay, share or redaction. https://github.com/winfunc/opcode

**Claude Code built-ins.** `/resume` (session picker), `Ctrl+O` transcript view in the terminal, `/export` (plain text only), `/usage` (cost), `/insights` (aggregate HTML report, not a transcript), `/rewind`. Share links exist only for cloud and Remote Control sessions, need a claude.ai sign-in and do not redact secrets. No Codex, no replay, no single-file share. https://code.claude.com/docs/en/commands, https://code.claude.com/docs/en/share-sessions

**Tracing platforms (Langfuse, LangSmith, Arize Phoenix, Helicone).** Official Claude Code (and mostly Codex) integrations via hooks or a proxy, installed before the session, sending traces to a hosted or self-hosted server. LangSmith redacts by default. None reads old sessions from disk without setup, and none produces an offline single-file replay. https://langfuse.com/integrations/developer-tools/claude-code, https://docs.langchain.com/langsmith/trace-claude-code, https://arize.com/docs/phoenix/integrations/coding-agents/claude-code, https://docs.helicone.ai/integrations/anthropic/claude-code

## Others found

- **es617/claude-replay**: see the verdict. https://github.com/es617/claude-replay
- **tojacob03/agentvcr**: see the verdict. https://github.com/tojacob03/agentvcr
- **kenn-io/agentsview**: see the verdict. https://github.com/kenn-io/agentsview
- **markrussinovich/agent-session-insights** (114 stars): offline report and player HTML with per-turn token and cost estimates; the player steps but does not auto-play. Python 3.12 + Playwright. https://github.com/markrussinovich/agent-session-insights
- **daaain/claude-code-log** (about 1.3k stars): Claude Code to HTML and Markdown, TUI, timeline, search; Codex in beta. No replay or redaction. https://github.com/daaain/claude-code-log
- **simonw/claude-code-transcripts** (about 1.75k stars): Claude Code to paginated HTML with gist publishing. No redaction. https://github.com/simonw/claude-code-transcripts
- **jerrywu001/cc-sessions-viewer** (424 stars): Tauri desktop viewer for 7 agents with diffs, cost and HTML export. No replay or redaction.
- Smaller: recensa (73 stars), Agent-Blackbox (86), sniffly (1.28k, stale since 2025-08), vibe-log-cli (339), claude-code-viewer (1.3k, a web client).
- About ten tiny repos (0 to 3 stars) created since October 2026 with the same pitch, for example wtergan/agentreel (1x-40x replay, redacted single HTML) and oguzhan-yildirim/agent-blackbox (per-category redaction counters).

## What this means for v1

1. Ship the combination, and make it feel finished: fast list, smooth 10k-event timeline, accurate diffs and costs.
2. The redaction preview (see exactly what will be removed, per rule, before export) is rare. Make it excellent.
3. Per-step cost and the summary header are things only analytics tools have today. Make them prominent in replays, because they make shared replays interesting ("this run cost $4.10").
4. Pick a name that is free on npm before any launch.
