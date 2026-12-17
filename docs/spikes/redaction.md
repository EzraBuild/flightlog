# Spike: redaction

Issue #5. Date: 2026-12-17.

## Result

It works well enough to share by default, with a preview. It is not a guarantee, and the export screen (#10) must say so.

`redactSession(session)` returns a copy without secrets, plus a list of findings for the preview: rule, label, a masked value such as `ghp_… (40 characters)`, how often, and where first. The original session is not changed.

## What is removed

| Kind | Replaced by |
|---|---|
| Keys and tokens with their own shape: Anthropic, OpenAI, AWS, GitHub, GitLab, Google, Slack, Stripe, npm, JWT and about 30 more | `[redacted:github]` and so on |
| Private keys, also in diffs, in file reads, escaped in JSON, or cut off before the end | `[redacted:private-key]` |
| Secrets known by what is around them: passwords in URLs, `Authorization` and `Cookie` headers, `--token x`, `curl -u`, `apiKey = "..."`, `headers.set("x-api-key", "...")` | `[redacted:assignment]` and so on |
| Every value in a `.env` file, and variables printed by commands that touch one | `[redacted:env]` |
| Those values again wherever else they appear, even earlier in the session | `[redacted:known]` |
| Email addresses | `[email]` |
| Home folders, in every notation (`C:\Users\me`, `/c/Users/me`, `/home/me`, `C--Users-me-...`) | `~` |
| The local user name, unless it is a generic word such as "user" | `[redacted:username]` |

Every string in the session goes through this, so a field added later is covered too. Line counts never change, so diffs stay aligned.

Token prefixes follow the gitleaks rules (MIT) with looser lengths: hiding a harmless word is cheap, leaking a key is not.

## How it was tested

- **Test set:** 50 fake tokens, each in 13 forms (quoted, in a diff, after a line number, escaped JSON, after a colour code, URL-encoded, ...), 31 secrets known by context, and 31 lines of ordinary code that must stay as they are. The fakes are built at run time, so the repository contains nothing that looks like a key.
- **Independent check:** every real session on the dev machine was redacted, then scanned with gitleaks' own 219 rules. See the numbers below.
- **Too much?** 1.5% of 88,120 real steps had a secret hidden.

The real sessions found four problems the test set had missed. All are fixed and now in the test set:
1. A token right after an escaped line break (`\n`), a colour code or a URL-encoded character was missed, because a letter comes directly before it.
2. `key: '', apiKey: 'x'`: a rejected match hid the real secret inside it.
3. Commands that only mention `.env` had their whole output treated as secret.
4. Folders such as `app/users/[id]` were treated as home folders.

### gitleaks on the redacted sessions

| gitleaks rule | Raw sessions | After redaction |
|---|---|---|
| JWT | 43 | 0 |
| Azure client secret | 26 | 0 |
| curl authorization header | 9 | 0 |
| Google API key | 5 | 0 |
| AWS access key | 2 | 0 |
| Home folder paths (our own check) | not counted | 0 |
| Private key | 8 | 5, all code that builds a key file, no key |
| curl `-u` | 2 | 1, a shell variable |
| Sourcegraph, LinkedIn, Dropbox | 10 | 10, git hashes and identifiers |
| Generic API key | 2,037 | 1,827, identifiers, file names and public keys |

The leftovers were judged by their shape (letters and digits replaced), not read one by one, so a secret among the generic ones can't be ruled out completely.

Run it: download `gitleaks.toml`, then `GITLEAKS_TOML=<file> FLIGHTREEL_LOCAL=1 FLIGHTREEL_REPORT=<file> pnpm vitest run tests/local/redact-real.test.ts`. It takes over 10 minutes, nearly all of it in the gitleaks rules.

## Speed

About 0.12 s per million characters. A 12-million-character session takes 1.4 s. The largest real main log (31 million characters) takes 3.7 s, which is over the 3 s export budget on its own (#10 can run it in a worker while the preview loads).

## Known limits

- A secret with no known shape, no telling name and no `.env` file behind it is not found. Example: "the password is bluehorse".
- Names of people, companies, customers, internal hosts and repositories are not removed.
- Images are not kept by the parser, only counted, so they can't leak but are not shown either.
- The project's `.env` files on disk are not read yet. The engine accepts such values (`knownSecrets`); the export (#10) will pass them in.
