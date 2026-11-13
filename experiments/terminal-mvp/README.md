---
metadata:
  change-policy: >-
    Do not modify this Markdown file together with source code or other non-Markdown
    files. Submit changes in a separate documentation-only pull request for review
    and approval. The recommended reviewer is taowen-paraflow.
---

# Terminal MVP (archived, insecure)

**Do not deploy or run this prototype.** It is kept only as a record of the first
attempt at sharing a Linux terminal through a Durable Object relay. It was briefly
deployed to `clayton.connect-screen.com` on 2026-11-13, then stopped after review.
The production implementation lives in `packages/` and follows
[SECURITY_MODEL.md](../../docs/SECURITY_MODEL.md).

## What it did

- A Go agent ran a shell in a PTY and streamed its output over a WebSocket.
- One Durable Object per host forwarded output to browsers and keyboard and resize
  commands back to the agent, and replayed the last 128 KiB of output.
- A static page rendered the terminal with xterm.js.

## Why it was replaced

- **Host impersonation.** The agent and viewers shared one bearer token. Anyone with
  the viewer link could connect as the agent, replace the real host, show a fake
  terminal, and capture keystrokes, including passwords.
- **Token leaked into the shell.** The agent passed its whole environment, including
  the token, to the shell, so `env` printed it and the replay buffer sent it to
  every later viewer.
- **No device model.** One token served every host and viewer, with no pairing,
  expiry, per-device revocation, or audit trail.
- **Credentials in URLs.** The token travelled in WebSocket query strings and page
  links.
- **No end-to-end encryption.** The relay could read every keystroke and all output.
- **No origin checks or content security policy.**
- **Account restrictions bypassed.** It was run with an explicit `bash` for an
  account whose login shell was `nologin`.
- **Quality gaps.** It had no integration tests, an unversioned protocol, untyped
  errors, and a byte-based replay buffer that could cut escape sequences in half.
  Its UX showed endless retries on a wrong token and had no mobile keys.
