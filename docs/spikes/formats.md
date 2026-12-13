# Spike: parsing real agent sessions

Issue #2. Date: 2026-12-13.

## Result

The idea works. Every real session on the dev machine parses without a crash:

| | |
|---|---|
| Sessions | 88 (75 Claude Code 2.1.27x-2.1.34x, 13 Codex 0.116) |
| Log size | 2.9 GB, largest file 418 MB |
| Steps produced | 97,845 |
| Crashes / corrupt lines / unknown records / unmatched tool results | 0 / 0 / 0 / 0 |
| Time, all sessions, one thread | 33 s; largest file 5.6 s |
| Heap after all sessions | 67 MB |

No Gemini CLI sessions exist on the dev machine. The Gemini parser follows the CLI's own loader (`packages/core/src/services/chatRecordingService.ts`) and is tested on fixtures only. Risk: medium until someone runs it on real Gemini logs.

Opening a 418 MB session takes about 5.6 s. That is too slow for "click and see". Spike #4 (scale) adds the cached index and measures the list budget; opening a huge session needs a progress indicator.

## Where logs live and how long they are kept

| Agent | Location | Override | Retention |
|---|---|---|---|
| Claude Code | `~/.claude/projects/<project>/<session>.jsonl`; subagents in `<session>/subagents/agent-<id>.jsonl` | `CLAUDE_CONFIG_DIR` | Deleted after `cleanupPeriodDays`, default **30 days**, minimum 1. Set it in `~/.claude/settings.json`, e.g. `{ "cleanupPeriodDays": 365 }`. |
| Codex CLI | `~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<uuid>.jsonl` | `CODEX_HOME` | Not deleted automatically. |
| Gemini CLI | `~/.gemini/tmp/<project>/chats/session-<time>-<id>.jsonl` (older: `.json`); subagents in `chats/<parent-id>/` | `GEMINI_CLI_HOME` (replaces the home folder) | `general.sessionRetention` in `settings.json`: `enabled` (default true), `maxAge` (default `"30d"`), `maxCount`, `minRetention` (`"1d"`). |

Sources: https://code.claude.com/docs/en/claude-directory, https://code.claude.com/docs/en/settings-reference, https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/session-management.md, the Gemini CLI source for paths and `GEMINI_CLI_HOME`, and real Codex rollouts.

## Format notes

**Claude Code**
- One record per line. Conversation records (`user`, `assistant`, `system`) have a `uuid`. About 25 other record types are sidecar metadata (`api-request-blob`, `file-history-snapshot`, `queue-operation`, ...). We skip them by reading the first bytes of the line, without decoding or parsing; that skips about 1 GB of the 2.9 GB.
- Assistant responses are streamed as **one line per content block**, all with the same `message.id` and a repeated, growing `usage`. Usage is de-duplicated by message id (last value wins). Counting per line would over-count tokens about 2-3x.
- Recent models omit thinking text (`thinking: ""` with a signature). Those blocks are hidden.
- Tool results carry a structured `toolUseResult`: Edit/Write include `structuredPatch` and the original file; Bash includes stdout/stderr and sometimes `bashEditDiff` (files changed by the command). Spike #3 uses these.
- Titles: `custom-title` > `ai-title` > first prompt. `cost-state` records Claude Code's own cost. `pr-link` records PRs.
- Prompts contain harness text (`<system-reminder>`, slash command tags, `<local-command-stdout>`); we strip or reformat it.
- Unknown conversation records become an "unknown event" step; unknown sidecar records are only counted.

**Codex CLI**
- Envelope `{timestamp, type, payload}` with `session_meta`, `turn_context`, `response_item`, `event_msg`, `compacted`. Very old rollouts have no envelope; supported.
- Each user prompt and assistant message is recorded twice (a response item and an event). We keep one.
- Shell output format changed over time: JSON `{output, metadata}` and `Exit code: N / Wall time / Output:` text. Both are parsed.
- Token counts are cumulative (`total_token_usage`) and the event is sometimes repeated; we use deltas of the total. `input_tokens` includes cached tokens.
- `apply_patch` is a `custom_tool_call` (newer) or a shell argv (older).

**Gemini CLI**
- Newer versions write JSONL: a metadata line, message records (a later record with the same id replaces the earlier one), `$set`, `$patch` and `$rewindTo` records. Older versions write one JSON document. Both are handled; rewinds are applied like the CLI does.
