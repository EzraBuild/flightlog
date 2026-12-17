# Spike: parsing real agent sessions

Issues #2, #17 and #19. Updated 2026-12-17.

## Result

The idea works. Every real session on the dev machine parses without a crash:

| | |
|---|---|
| Sessions | 103 (90 Claude Code, 13 Codex 0.116) |
| Log size | 3.2 GB of main logs (largest 418 MB) plus 5.7 GB in 892 subagent transcripts |
| Steps produced | 132,006 |
| Crashes / corrupt lines / unknown records / unmatched tool results | 0 / 0 / 0 / 0 |
| Time, all sessions, one thread | 50 s |
| Slowest session | 26 to 32 s: a 20 MB main log with 5.3 GB in 612 subagent transcripts |
| Heap after all sessions | 71 MB |

**Checked against the raw logs.** `tests/local/raw-recount.test.ts` recounts every Claude Code session without our parser:

| | Raw logs | Flightreel |
|---|---|---|
| Subagent transcripts | 892 | 892 |
| Tool calls | 91,812 | 91,812 |
| Lines added / removed by edit tools | 672,438 / 33,999 | 672,438 / 33,999 |
| Output tokens | 71,749,954 | 71,749,954 |

All 13 Codex sessions match the token totals Codex records itself.

The first version of this spike reported success while dropping 543 nested and unreferenced subagent transcripts. "No crashes" did not catch that; the recount did.

No Gemini CLI sessions exist on the dev machine. The Gemini parser follows the CLI's own loader (`packages/core/src/services/chatRecordingService.ts`) and is tested on fixtures only. Risk: medium until someone runs it on real Gemini logs.

Parsing runs at roughly 165 MB/s on one thread, so a session with gigabytes of subagents can't be read in full when it is opened. Spike #4 (scale) covers the cached index, worker threads and loading subagents on demand.

## Where logs live and how long they are kept

| Agent | Location | Override | Retention |
|---|---|---|---|
| Claude Code | `~/.claude/projects/<project>/<session>.jsonl`; subagents in `<session>/subagents/agent-<id>.jsonl` | `CLAUDE_CONFIG_DIR` | Deleted after `cleanupPeriodDays`, default **30 days**, minimum 1. Set it in `~/.claude/settings.json`, e.g. `{ "cleanupPeriodDays": 365 }`. |
| Codex CLI | `~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<uuid>.jsonl` | `CODEX_HOME` | Not checked yet. To confirm before the empty state (#6) says anything about it. |
| Gemini CLI | `~/.gemini/tmp/<project>/chats/session-<time>-<id>.jsonl` (older: `.json`); subagents in `chats/<parent-id>/` | `GEMINI_CLI_HOME` (replaces the home folder) | `general.sessionRetention` in `settings.json`: `enabled` (default true), `maxAge` (default `"30d"`), `maxCount`, `minRetention` (`"1d"`). |

Sources: https://code.claude.com/docs/en/claude-directory, https://code.claude.com/docs/en/settings-reference, https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/session-management.md, the Gemini CLI source for paths and `GEMINI_CLI_HOME`, and real Codex rollouts.

## Format notes

**Claude Code**
- One record per line. Conversation records (`user`, `assistant`, `system`) have a `uuid`. About 25 other record types are sidecar metadata (`api-request-blob`, `file-history-snapshot`, `queue-operation`, ...). We skip them by reading the first bytes of the line, without decoding or parsing; that skips about 1 GB of the 2.9 GB.
- Assistant responses are streamed as **one line per content block**, all with the same `message.id` and a repeated, growing `usage`. Usage is de-duplicated by message id (last value wins). Counting per line would over-count tokens.
- Recent models omit thinking text (`thinking: ""` with a signature). Those blocks are hidden. A response with nothing else still used tokens (one real case: 128,000), so it gets a "hidden thinking" step.
- Tool results carry a structured `toolUseResult`: Edit/Write include `structuredPatch` and the original file; Bash includes stdout/stderr and sometimes `bashEditDiff` (files changed by the command). Spike #3 uses these.
- Titles: `custom-title` > `ai-title` > first prompt. `cost-state` records Claude Code's own cost. `pr-link` records PRs.
- Prompts contain harness text (`<system-reminder>`, slash command tags, `<local-command-stdout>`); we strip or reformat it.
- Unknown conversation records become an "unknown event" step; unknown sidecar records are only counted.

- Subagents can start subagents, at any depth, all stored flat in `<session>/subagents/`. `agent-<id>.meta.json` gives the parent agent, tool call and depth. Any tool can start one (`Agent`, `Skill`, ...).
- Forked subagents start with a **copy of their parent's records**, with the same `uuid`s. Copies are skipped, or steps and tokens would count twice.
- 30 transcripts have no matching tool call. They are shown by start time, with a note.
- Lines can contain raw U+2028 inside strings. `node:readline` splits on it and breaks the record; our reader splits on `\n` only.

**Codex CLI**
- Envelope `{timestamp, type, payload}` with `session_meta`, `turn_context`, `response_item`, `event_msg`, `compacted`. Very old rollouts have no envelope; supported.
- Each user prompt and assistant message is recorded twice (a response item and an event). We keep one.
- Shell output format changed over time: JSON `{output, metadata}` and `Exit code: N / Wall time / Output:` text. Both are parsed.
- Token counts are cumulative (`total_token_usage`) and the event is sometimes repeated; we use deltas of the total. `input_tokens` includes cached tokens.
- `apply_patch` is a `custom_tool_call` (newer) or a shell argv (older).

**Gemini CLI**
- Newer versions write JSONL: a metadata line, message records (a later record with the same id replaces the earlier one), `$set`, `$patch` and `$rewindTo` records. Older versions write one JSON document. Both are handled; rewinds are applied like the CLI does.
