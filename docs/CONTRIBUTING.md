# Contributing to Clayton

This guide is for developing Clayton itself. To share a terminal, start with the [README](../README.md) and the
[usage guide](GUIDE.md). Use the [glossary](GLOSSARY.md) for Clayton's terminology, [AGENTS.md](../AGENTS.md) for
engineering rules and [TESTING.md](TESTING.md) for verification.

## Issues and pull requests

Pull requests can currently be opened only by repository collaborators with write access. Everyone else is welcome to
open an issue describing the problem or the outcome they need; the maintainers decide whether and how to implement it.

- Write issues, pull requests, commit messages and code comments in English.
- Format pull request titles as Conventional Commits: `<type>(<optional-scope>): <imperative summary>`, for example
  `feat(cli): share the terminal title` or `chore: update dependencies`.
- In issues, describe the problem, the expected behavior and the smallest reproduction. For feature requests, describe
  the user need and the desired outcome.
- In pull requests, explain the change, link related issues, and include the verification you actually ran and any
  limitations. Fill in the compatibility section for any change to an API, WebSocket frame, encrypted message, stored
  record or CLI state file.
- Compatibility is mandatory unless the human user or maintainer explicitly requires the particular breaking change.
  Follow [CODE_REVIEW.md](CODE_REVIEW.md).
- Report vulnerabilities privately as described in [SECURITY.md](../SECURITY.md), never in an issue.

## Local development

Install Git and the Node
version in [.nvmrc](../.nvmrc). Use Corepack to select the pnpm version pinned in [package.json](../package.json):

```sh
corepack enable
pnpm install --frozen-lockfile
```

Run the browser application and the Worker together with Vite. The Worker and its Durable Object run in a local
`workerd`; no Cloudflare account or production secret is needed:

```sh
pnpm dev
```

In another terminal, share a shell with that local relay and open the printed link:

```sh
node packages/cli/src/cli/entrypoint.ts share --relay http://localhost:5173
```

Build the distributable CLI with `pnpm build:cli`; the bundle is `packages/cli/dist/cli.js`.

### Deploying

The repository's `wrangler.jsonc` describes only local development. A deployment keeps its own Wrangler configuration
(Worker name, account, `APP_ORIGIN`, rate-limit namespace) outside the repository and builds with it:

```sh
CLAYTON_WORKER_CONFIG=/path/to/wrangler.production.jsonc pnpm build
npx wrangler deploy
```

### Third-party licenses

Everything Clayton distributes carries the license texts of the third-party code inside it: the CLI package's
`THIRD-PARTY-NOTICES.txt`, the agent helper's `/doc/agent/THIRD-PARTY-NOTICES.txt`, and Clayton Web's
`/THIRD-PARTY-NOTICES.md`. Builds collect them and fail when a bundled package ships no license text. If a package's
npm tarball omits a license its repository carries, save that upstream license in `scripts/licenses/` and map the exact
package version to it in `scripts/third-party-notices.ts`; an update to that package then needs the same check again.

The CLI's only runtime dependency is the native PTY, `@lydell/node-pty`, pinned to an exact version: it ships prebuilt
binaries for each platform and runs no install script. Everything else is bundled.

### Agent documents

`pnpm agent:codegen` bundles `packages/agent` into one ES module and embeds it, with
`packages/worker/content/agent-guide.md`, in the guide the Worker serves at `/doc/agent.md`. Install, build, and the
Worker and agent test scripts run it; run it yourself after changing the helper or the guide. The OpenAPI and AsyncAPI
documents at `/doc/api/` are generated from the protocol schemas in `packages/client` at request time.

### Database migrations

The relay's Durable Object schema lives in `packages/worker/src/terminal-relay/schema/terminal-relay-do`. After changing
it, generate a migration with the pinned Drizzle CLI and commit the generated files:

```sh
pnpm db:generate:terminal-relay-do --name <what-changed>
```

## Before proposing a change

Run `pnpm lint`, `pnpm typecheck` and the test suites related to your change (see [TESTING.md](TESTING.md)). New
behavior starts with a failing acceptance scenario through a supported product boundary. Follow the
[Code of Conduct](../CODE_OF_CONDUCT.md); use [Support](../SUPPORT.md) to choose the right channel for questions.
