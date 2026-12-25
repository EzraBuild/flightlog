# X drafts

**Post** (with replay.gif):

See exactly what your AI coding agent did.

Flightreel replays any Claude Code, Codex or Gemini CLI session like a video: every prompt, command, diff and error, with tokens and cost.

Share one as a single HTML file, with secrets removed.

npx flightreel

**Reply 1:**

It reads the logs your agent already saves. Nothing is uploaded: it runs on your computer, and an export is one file that makes no network requests.

Before you share, it shows every secret it removed.

**Reply 2:**

Also in there:
- search every session ("when did it change auth.ts?")
- cost per step at API prices
- subagents under the step that started them
- live updates while the agent works

https://flightreel.pages.dev
https://github.com/EzraBuild/flightlog
