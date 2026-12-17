# Spike: scale

Issue #4. Date: 2026-12-17. Dev machine: 12 cores, Windows 11.

## Session list

Budget: opens in under 2 s with 500 sessions.

| | 500 synthetic sessions (212 MB) | 103 real sessions (8.9 GB) |
|---|---|---|
| First open ever: titles and dates | 0.9 s | 0.4 s |
| Open with cache: everything | 0.1 to 0.3 s | 0.2 to 0.8 s |
| First full read, in the background | 2.6 s | 54 to 63 s |

In the real first read, 63 of 103 sessions are done after 10 s and 102 after 20 s. The last one has 5.3 GB of subagents and takes about 40 s on its own.

How it works:
- `SessionIndex.open()` lists every session from the cache in `~/.flightlog/index.json`. Sessions not in the cache get a quick look at the first and last 128 KB: title, start and end.
- `SessionIndex.refresh()` reads new and changed sessions in full in worker threads, newest first. Old totals stay visible, marked stale, until the new ones are ready.
- A session is re-read when the size or time of its log or of any subagent transcript changes.
- Transcripts are summarized one at a time and then dropped, so memory does not grow with log size.
- The cache is written to a temporary file and renamed. A broken, old or unwritable cache never blocks the list.

Checked on the real sessions: the quick look gives the same title and end time as the full read for 103 of 103. The start time is late for 5 of them until the full read is done, because they contain older, copied history.

Decisions:
- **No incremental reads of appended logs.** A changed session is read again from the start. Only running sessions change, and a typical one takes well under a second. Worth revisiting if live mode needs it.
- **Working time** (`activeMs`) is tool run time plus gaps of up to 5 minutes. Waiting for an answer from the user does not count.

Run it: `pnpm build && pnpm perf`. CI runs it on every PR.
