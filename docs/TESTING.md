---
metadata:
  change-policy: >-
    Do not modify this Markdown file together with source code or other non-Markdown
    files. Submit changes in a separate documentation-only pull request for review
    and approval. The recommended reviewer is taowen-paraflow.
---

# Testing

## Commands

```sh
pnpm lint
pnpm typecheck
pnpm test:worker
pnpm test:daemon
pnpm test:web
pnpm test:e2e
```

Run only related suites during development. `pnpm ci:check` reproduces the
combined CI validation.

## Test boundaries

- **Worker** tests run the real Worker and Durable Objects in workerd and enter
  through production HTTP and WebSocket routes.
- **Daemon** tests run the production daemon against the real Worker, with a real
  PTY and a real shell. They observe behavior through the protocol a browser uses.
- **Web** tests render the complete application and exercise visible controls.
- **End-to-end** tests run the real daemon, the Worker under `wrangler dev`, and a
  real browser for happy-path journeys, at a desktop (1280×720) and a phone
  (390×844) viewport.

Each fixture owns the hosts, devices, and processes it creates and releases them
on success, failure, and cancellation.

Security guarantees in [SECURITY_MODEL.md](SECURITY_MODEL.md) are behavior and are
tested like behavior: for example, that a device credential cannot open the host
connection, that a revoked device is disconnected and can no longer decrypt, and
that the shell environment contains no Clayton secrets.

Follow [AGENTS.md](../AGENTS.md) for scenario, fake, and timer rules. Visual layout
checks remain manual; record results and screenshots in the pull request, not in
the repository.
