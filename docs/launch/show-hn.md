# Show HN draft

**Title** (80 characters at most):

Show HN: Flightreel – replay what your AI coding agent did

**Link:** https://flightreel.pages.dev

**Text:**

Coding agents now work alone for an hour at a time, and when you come back you don't really know what they did. The terminal scrolled away, and the session log is thousands of lines of JSON.

Flightreel reads the logs that Claude Code, Codex and Gemini CLI already save on your computer, and turns each session into a timeline: every prompt, command with its output, edit as a diff, and error, with tokens and estimated cost per step. You can play a session back like a video at 1x to 20x. Long pauses are shortened, and the file tree lights up as the agent touches files.

You can share a session as one HTML file. It works offline, makes no network requests, and removes secrets first: about 50 kinds of keys and tokens, values from the project's .env files, emails, your user name and home folder. Before you save, it lists everything it removed. It can't catch a password that looks like an ordinary word, and the export page says so.

It also searches across all sessions ("when did the agent change auth.ts?") and updates an open session live while the agent works.

Some things I learned on the way:
- Claude Code writes one log line per content block, all repeating the same growing token usage, so naive counting doubles the cost.
- Forked subagents copy their parent's history into their own log.
- Real logs had 75 kinds of records. The fixtures cover all of them, and a check fails when a new kind appears.

Everything runs locally: `npx flightreel` starts a server on 127.0.0.1 and opens your browser. No account, no upload.

The replay on the page is a real Claude Code session, exported with Flightreel. The code is MIT-licensed: https://github.com/EzraBuild/flightlog

I'd like to hear what you would use it for, and which agents to support next.
