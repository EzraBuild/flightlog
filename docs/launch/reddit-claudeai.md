# r/ClaudeAI draft

**Check before posting:** the sidebar rules on the day. Other sites say the subreddit limits self-promotion (about one post in ten about your own project) and has used a "Built with Claude" flair for projects. Not confirmed on Reddit itself.

**Flair:** the one for projects or showcases, if there is one.

**Title:** I built a replay viewer for Claude Code sessions: every prompt, command, diff and error, like a video

**Body:**

When Claude Code works for an hour on its own, I want to see how it got to the result, not only the diff. So I built Flightreel.

It reads the session logs Claude Code already saves in `~/.claude/projects` and shows each session as a timeline: prompts, messages, thinking, commands with output, edits as diffs, errors, and tokens and cost per step. You can replay it at 1x to 20x, and the file tree lights up as files are touched. Subagents show up under the step that started them.

A few things that might be useful to people here:
- Claude Code deletes sessions after 30 days by default. Set `cleanupPeriodDays` in your settings to keep them longer.
- The costs are at API list prices, per response, including cache writes. They matched Claude Code's own recorded cost on every record I could compare.
- You can export a session as one HTML file, with secrets removed, to share a good (or terrible) run.

It runs locally with `npx flightreel`. No account, nothing uploaded. Codex and Gemini CLI logs work too.

Replay of a real session: https://flightreel.pages.dev
Code (MIT): https://github.com/EzraBuild/flightlog

Feedback welcome, especially on what you'd want to see in a session that isn't there.
