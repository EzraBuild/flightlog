# r/ChatGPTCoding draft

**Check before posting:** the sidebar rules on the day. Other sites say the subreddit runs a recurring self-promotion thread for projects, and that a bot removes posts from accounts with little karma. If the rules say projects go in that thread, post this there as a comment instead.

**Title:** Replay what your coding agent did: Codex, Claude Code and Gemini CLI sessions as a timeline you can play back

**Body:**

Codex, Claude Code and Gemini CLI all save every session on your computer, but reading those logs is painful. Flightreel turns them into a timeline:

- every prompt, command with its output, edit as a diff, and error
- tokens and estimated cost per step
- replay at 1x to 20x, with long pauses shortened
- search across all sessions ("when did it change auth.ts?")
- export one session as a single HTML file, with secrets removed and a preview of what was removed

It runs locally (`npx flightreel`), with no account and no upload.

Replay of a real session: https://flightreel.pages.dev
Code (MIT): https://github.com/EzraBuild/flightlog

Which agents should it read next?
