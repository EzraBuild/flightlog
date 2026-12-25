# Security

Flightreel reads the session logs of coding agents. Those logs can hold your code, file paths and secrets, so they never leave your computer: Flightreel has no account, no server of its own and no telemetry.

## What it protects

- **The local server** listens on 127.0.0.1 only. It answers only to its own address (this stops DNS rebinding), refuses API requests from other websites, and gives sessions only to a browser that holds the key from the link printed in the terminal. The key lives in an HttpOnly, SameSite=Strict cookie and in `~/.flightreel/token`, which only your account can read.
- **The viewer** loads nothing from the internet and can contact nothing but the local server.
- **Exports** remove keys and tokens of about 50 kinds, private keys, passwords in URLs and headers, values from the project's `.env` files, email addresses, your user name and home folder paths, and list everything they removed before you save. An exported file makes no network requests.

## Known limits

- Redaction finds secrets by their shape or their name. A password that looks like an ordinary word, or a secret in a format it does not know, stays in the export. Look through a file before you share it.
- Other programs running as your user can read the logs and the key file anyway; the key keeps out other accounts on the same computer and websites in your browser.
- The optional shell hook (`flightreel hooks install`) keeps copies of the diffs of shell commands in `~/.flightreel`, readable only by your account.

## Reporting a problem

Please do not open a public issue for a security problem. Report it privately through the repository's **Security** tab: **Report a vulnerability** (https://github.com/EzraBuild/flightlog/security/advisories/new).

Useful to include: the version (`flightreel --version`), your operating system, and what someone could do. Do not send real session logs or secrets; a made-up example is enough.

A secret that an export failed to remove counts too: describe its shape (for example "a key that starts with `abc_` and is 40 characters long"), never the secret itself.
