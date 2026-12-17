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
- `SessionIndex.open()` lists every session from the cache in `~/.flightreel/index.json`. Sessions not in the cache get a quick look at the first and last 128 KB: title, start and end.
- `SessionIndex.refresh()` reads new and changed sessions in full in worker threads, newest first. Old totals stay visible, marked stale, until the new ones are ready.
- A session is re-read when the size or time of its log or of any subagent transcript changes.
- Transcripts are summarized one at a time and then dropped, so memory does not grow with log size.
- The cache is written to a temporary file and renamed. A broken, old or unwritable cache never blocks the list.

Checked on the real sessions: the quick look gives the same title and end time as the full read for 103 of 103. The start time is late for 5 of them until the full read is done, because they contain older, copied history.

Decisions:
- **No incremental reads of appended logs.** A changed session is read again from the start. Only running sessions change, and a typical one takes well under a second. Worth revisiting if live mode needs it.
- **Working time** (`activeMs`) is tool run time plus gaps of up to 5 minutes. Waiting for an answer from the user does not count.

Run it: `pnpm build && pnpm perf`. CI runs it on every PR.

## Opening a session

Only the main log is read when a session opens. Each subagent is listed with its label and read when it is expanded (`OpenSession`).

| Real session | Open | Read everything |
|---|---|---|
| 20 MB main log, 5.3 GB in 612 subagents | 0.19 s | 33 s |
| 418 MB main log (largest) | 2.4 s | 2.9 s |

- Opening on demand and then expanding everything gives exactly the same steps as a full read, for all 103 real sessions (`tests/local/open-real.test.ts`).
- Sessions from older Claude Code versions have no subagent metadata, so their parents are unknown until everything is read. Those are read in full.
- A 418 MB main log still takes over 2 s: the session page needs a loading state with progress (#7).

## Scrolling 10,000 steps

Budget: 60 fps. Measured in Chrome on the real session page (#7) with the real parser and generated steps: diffs with syntax colours, command output, text.

| | Average fps | 95% of frames under | Slowest frame |
|---|---|---|---|
| Reading speed (40 px per frame) | 141 | 7 ms | 21 ms |
| Fast (400 px per frame) | 143 | 7 ms | 21 ms |
| Dragging the scrollbar (6,000 px per frame) | 140 | 7 ms | 28 ms |

At most 19 rows exist in the page at once. What made the difference:

- Estimated row heights are kept, and the list only measures again what changed. Before, every scroll went over all 10,000 rows (fast scrolling ran at 50 fps).
- Rows that appear while scrolling too fast to read stay an outline until it slows down (dragging ran at 40 fps).
- Syntax colours are worked out when the browser is idle, newest rows first, and dropped for rows that are gone again.

Run it: `pnpm perf:scroll` (`PW_CHANNEL=chrome` uses the installed Chrome). CI runs it with a looser limit, because shared machines are noisy.
