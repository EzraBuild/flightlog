# LinkedIn draft

Coding agents now work for an hour on their own. Then you come back and review a pull request without knowing how they got there.

I built Flightreel to fix that. It reads the session logs that Claude Code, Codex and Gemini CLI already keep on your computer and turns each one into a timeline you can replay like a video: every prompt, every command and its output, every edit as a diff, every error, with tokens and cost per step.

Two things mattered most to me:

1. Privacy. It runs only on your computer. Nothing is uploaded.
2. Sharing safely. A session can be exported as one HTML file that works offline. Secrets, .env values, emails and home folder paths are removed first, and you see the list before you save.

For team leads, it answers "what did the agent actually do here?" in a minute instead of an afternoon.

Try the replay of a real session: https://flightreel.pages.dev
The code is open source (MIT): https://github.com/EzraBuild/flightlog

(GIF: replay.gif)
