---
metadata:
  change-policy: >-
    Do not modify this Markdown file together with source code or other non-Markdown
    files. Submit changes in a separate documentation-only pull request for review
    and approval. The recommended reviewer is taowen-paraflow.
---

# Contributing to Clayton

See [AGENTS.md](../AGENTS.md) for engineering rules, [TESTING.md](TESTING.md) for
verification, [SECURITY_MODEL.md](SECURITY_MODEL.md) for security constraints, and
[CODE_REVIEW.md](CODE_REVIEW.md) for review.

## Issues and pull requests

- Write issues, pull requests, and code comments in English.
- Format pull request titles as Conventional Commits:
  `<type>(<optional-scope>): <imperative summary>`.
- In pull requests, describe the user-visible slice ("After this, a user can ...
  and see ..."), the verification you ran, and any limitations.
- Keep Markdown changes in documentation-only pull requests, separate from code,
  configuration, and dependency changes.
- For a changed external contract, include the affected peers, mixed-version
  verification in both directions, and rollout and recovery consequences.
- For a change that touches access, pairing, encryption, the shell environment, or
  input handling, state which guarantees in SECURITY_MODEL.md it affects and how
  they are tested.

## Local development

Install the Node version in [.nvmrc](../.nvmrc) and enable Corepack so the pinned
pnpm version is used:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
```

Local development uses isolated local services and needs no production
credentials. Before proposing a change, run `pnpm lint`, `pnpm typecheck`, and the
relevant suites in [TESTING.md](TESTING.md).

## Experiments

`experiments/` holds archived prototypes. They are excluded from the workspace,
linting, type checking, tests, and deployment. Do not build on them or deploy them.
