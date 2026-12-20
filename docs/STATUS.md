# Status

Last updated: 2026-12-20

## Done
- **Landing page live:** https://flightreel.vercel.app (Vercel project "flightreel", Hobby plan, deployed from `site/` on 2026-12-20). It plays a real Claude Code session, exported with Flightreel. Security headers from `site/vercel.json` are served. Redeploy: `vercel deploy site --prod --project flightreel`.
- Competition check: `docs/COMPETITION.md`. Nothing does all of v1; agentvcr, claude-replay and agentsview each cover part of it.
- Private repo `EzraBuild/flightlog`, `v1` milestone with 14 issues in build order. `main` only changes through pull requests.
- CI: typecheck, lint, format, build; unit tests, budgets and browser tests on Linux, macOS and Windows; frame times on Linux. `scripts/merge`.
- Spike #2, formats: Claude Code, Codex and Gemini CLI parsers. All 103 real local sessions parse with zero crashes, and tool calls, line counts, output tokens and subagents match an independent recount of the raw logs exactly (#17, #19). See `docs/spikes/formats.md`.
- Spike #3, diffs: diffs from Edit/Write/MultiEdit, Claude Code command diffs, Codex apply_patch and Gemini edits. See `docs/spikes/diffs.md`.
- Spike #4, scale: 500 sessions list in 0.9 s the first time and 0.1 to 0.3 s after that. A session with 5.3 GB of subagents opens in 0.2 s. 10,000 steps scroll at over 100 fps on the dev machine. See `docs/spikes/scale.md`.
- Spike #5, redaction: secrets, emails and home folders are removed, with a list of findings for the preview. Checked against gitleaks' own rules on real sessions. See `docs/spikes/redaction.md`.
- **All four risk spikes are done. None of them shows a reason to stop.**
- Session list (#6): `flightreel` starts a local server, opens the browser and lists every session with date, active time, tokens, estimated cost, lines and files changed, commands and errors. Filter by project, agent and text; sort by any column; dark and light theme; loading, empty, error, damaged-log and server-stopped states. Screenshots in `docs/screenshots/` (made-up sessions; redo with `pnpm build && node e2e/screenshots.ts`).
- Timeline (#7): open a session and see every step: prompts, messages (Markdown), thinking, commands with output, edits as coloured diffs, failures in red, pauses, tokens and cost per step. Filters, search with marks, links to single steps, keyboard (`j`, `k`, arrows, Enter, `/`). Subagents open in place and are read only then. All 104 real sessions open (88,835 steps, no error, half of them within 0.14 s, the largest in 4.6 s).
- Replay and file tree (#8): play a session like a video at 1x to 20x, with long pauses shortened (at most 4 s at 1x), step back and forward, seek on a bar that marks prompts, changes and errors. The file tree lights up files as they are touched, with running +/− counts, and shows only one file's steps when clicked. The newest step stays in view unless you scroll up to read. Keys: space, arrows, 1 to 5, Escape. 10,000 steps replay at 20x at 144 fps.
- Summary header (#9): one sentence ("Changed 5 files (+43 −7), ran 5 commands (1 failed), 3m 23s, ~$0.29") and six numbers: active time and time in all, files with lines, commands, errors, tokens, estimated cost. The cost opens into a table per model with the price sources and date; Claude Code's own recorded cost is shown next to it when the log has one. Unknown prices say "cost unknown". On the real sessions, every settled session's summary equals its totals in the list (103 of 103; one was in use).
- Export (#10): any session as one HTML file that works offline, from the session page ("Export") or the command line (`flightreel export <session>`). The file holds the viewer, the session and only the code grammars it needs, and makes no network requests. Secrets, .env values, emails, the user name and home folders are removed by default, with a list of what was removed before saving. File contents and subagents can be left out. The file opens at a step with a link, and `#/play` or `#/play/20` starts the replay. A 10,000-step session exports in 1.6 s.
- Search across sessions (#11): "Search all sessions" in the top bar searches everything, or only changed files, commands, prompts or agent messages, in every agent's logs. Results arrive while the logs are read, newest session first, with the matching text marked; a result opens the session at that step. File searches skip sessions that never changed a matching file. On the dev machine's 3.2 GB of logs, the first results come after 0.4 to 3 s and a full search takes 11 to 29 s.
- Live updates (#12, the part without hooks): an open session updates by itself while its agent writes to the log, and a "Live" mark shows it. The page asks every 2 s while the log changed in the last 10 minutes, and every 8 s otherwise; an unchanged log costs one look at the file. At the end of the page, it stays at the end, like a terminal.
- Tests (#13): the fixtures now hold every kind of record found in the real logs (75 kinds; `tests/local/shapes-real.test.ts` fails when a new kind shows up). Edge cases have tests: a newer version with unknown records, a 5 MB output, a binary file, a session across two repositories, a log recorded on Windows, Windows line endings, an empty log. Unit tests, budgets and browser tests run in CI on Linux, macOS and Windows; frame times on Linux only. Every page passes the axe accessibility rules (WCAG 2.2 AA) in both themes.
- README, landing page and launch drafts (#14): `README.md` with install, use, privacy, retention settings and a GIF of a real replay. The landing page (`site/`) shows a real Claude Code session replaying inside it, recorded on 2026-12-19 on a throwaway project and exported with Flightreel. Drafts for Show HN, X, LinkedIn, r/ClaudeAI and r/ChatGPTCoding in `docs/launch/`, nothing posted. Licence notices for the bundled code and fonts ship in `dist/THIRD_PARTY_NOTICES.txt` and in every export.
- Cost estimates: API list prices read on 2026-12-17, worked out per response. On the same token counts they equal Claude Code's own cost for all 58 records that can be compared (`tests/local/cost-real.test.ts`). A model without a known price shows "Unknown", never a guess.
- Local server: answers only to its own address, refuses requests from other websites, and the page can load or contact nothing else.

## Not done
- `flightreel hooks install` (git snapshots through Claude Code hooks, optional in v1) is not built.
- Not on npm: the package is `private` until Ezra says to publish, so `npx flightreel` does not work yet. The landing page and README say so.
- Browser checks were done in the installed Chrome through Playwright, at 1440, 1024 and 390 px with a clean console. Claude in Chrome could not open local addresses on 2026-12-17 and was not connected on 2026-12-19.
- Search has no index: a full search reads every main log (11 to 29 s on 3.2 GB). Subagents are not searched.

## Risks
- Search reads every main log each time (no full-text index yet), so it takes seconds to tens of seconds on large histories. Steps of subagents are not searched.
- Crowded space (see `docs/COMPETITION.md`); Flightreel wins only on the combination and polish.
- Scale: real Claude Code logs on the dev machine total 8.9 GB, most of it subagents. The first full read takes about a minute in the background. Exporting or searching the largest session (5.3 GB) has to read all of it, about 30 s, so the 3 s export budget will not hold there (#10).
- Redaction can't find secrets without a known shape or name. The export needs a preview and a clear warning.
- Claude Code deletes transcripts after `cleanupPeriodDays` (default 30 days).
- Gemini CLI parser is tested on fixtures only (no real Gemini logs on the dev machine). Its docs say Antigravity CLI replaced it in June 2026, so fewer people may use it.
- Costs are estimates. They cover what the log holds: background requests that Claude Code does not log are missing. In unresumed sessions that was up to 14% of the recorded cost, and 31% and 57% in two others. Prices change, so `src/core/pricing.ts` needs a look before each release. GPT-6 long-prompt prices were checked on 2026-12-18. Older OpenAI models (gpt-5, gpt-5-codex, gpt-5.1-codex, gpt-5.2-codex, o3) and Gemini 2.5 Pro and Flash are not on the current price pages and show "Unknown".
- Anyone with an account on the same computer could open the local address while Flightreel runs.
- File changes made by shell commands in Codex and Gemini are not visible. The git snapshots through Claude Code hooks (`flightreel hooks install`, optional in v1) are not built: they change Claude Code's settings and need care. Planned after v1.
- A changed log is read again in full. For the largest real log (418 MB) that takes about 2 s per update.

## Ezra must decide or do
- **Name:** the product is now called Flightreel (#25). `flightreel` is free on npm but not reserved, so someone else could take it until the first publish. The package stays `private` until Ezra says to publish.
- **Optional:** buy flightreel.dev ($11.18 a year on 2026-12-17). Not bought.
- **Trademark check** for "Flightreel" has not been done.
- **Publish to npm** when ready: remove `"private": true`, choose a licence (now `UNLICENSED`), then `npm publish`. Until then someone else can take the name. After publishing, put `npx flightreel` on the landing page.
- **Make the GitHub repo public** or not; the launch drafts link only to the site.
- **Launch posts:** drafts in `docs/launch/`, nothing posted. Read each subreddit's rules on the day.
- **Vercel plan:** the site is on the free Hobby plan, which Vercel's terms limit to personal, non-commercial use (https://vercel.com/terms, https://vercel.com/docs/limits/fair-use-guidelines). Flightreel is free and unpublished now; if it becomes commercial, move the project to Pro. A custom domain (such as flightreel.dev) can be added in the project settings once bought.
- **Real credentials in your own logs:** while testing redaction, real-looking keys and tokens were found in the dev machine's session logs (not checked whether they still work). Rotate any that are still in use.
