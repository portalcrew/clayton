# Engineering Rules

These rules apply to the entire repository. Read [CONTRIBUTING.md](./docs/CONTRIBUTING.md) before opening an issue or
pull request. See [TESTING.md](./docs/TESTING.md) for delivery and testing guidance. Every code review must also follow
[CODE_REVIEW.md](./docs/CODE_REVIEW.md). Rules for `packages/web` are in
[packages/web/AGENTS.md](./packages/web/AGENTS.md).

## Repository setup

- Use the pinned Node and pnpm versions and install the locked workspace dependencies before building or testing.
  Clayton owns its CLI, browser application and cloud relay in one workspace.

## Product boundary

Clayton gives a browser a window into a terminal running on someone's own Linux, macOS or Windows machine. Whoever can type into that
terminal can do anything its operating-system account can do. Every design decision starts from that fact.

- Clayton is one product. The relay is an internal responsibility of the Clayton Worker, not a public platform.
- Terminal contents belong to the machine that runs them. The relay forwards ciphertext and keeps no copy of terminal input or
  output.
- Production and isolated local development are the supported environments. Local development must work without
  production secrets or remote test environments.
- Removing an authentication surface never authorizes anonymous access to a terminal.

## Trust boundary

The machine running `clayton share` is the only authority allowed to accept input into its terminal.

- Treat every value received from a browser, the relay, a WebSocket, a configuration file, an environment variable or
  persisted state as untrusted input.
- Process untrusted input in this order: decode as `unknown`, validate its schema, normalize and resolve
  security-sensitive targets, authorize the requested capability, execute, then record an audit event where one exists.
- Never let a remote assertion, a relay-provided identifier or a user-interface state bypass authorization or
  end-to-end encryption checks at the receiving end.
- Secrets (Computer credentials, device credentials, sharing tickets, connection tickets, encryption secrets) are never
  logged, never placed in URL query strings except single-use connection tickets, and are persisted on servers only as
  digests. Encryption secrets never reach any server.

## State modeling

Make illegal states unrepresentable.

- Represent protocol and lifecycle states with discriminated unions, not combinations of optional fields or booleans.
- Give each variant exactly the data that is valid in that state, using `readonly` properties for state values.
- Handle state variants exhaustively so a new variant causes a compile-time failure at every incomplete decision point.
- Express state changes through explicit transition functions. Do not mutate fields into a different state.
- Do not use type assertions, `Partial`, or non-null assertions to bypass state invariants. Only `as const` is allowed.

## Contracts

- Use `readonly` properties for protocol messages, domain values and port interfaces.
- Declare callbacks and port operations as function properties, such as
  `readonly send: (message: Message) => Promise<void>`, so `strictFunctionTypes` checks their parameter variance.
- Protocol contracts live in `packages/client`. It must run unchanged in browsers, Node and Workers.
- The CLI supports Linux, macOS and Windows on Node 22.19+ and 24.20+. Keep platform decisions (shell, state
  directory, file protection, process control) in small named functions that take the platform as an argument, and
  prove behavior with the integration suites, which CI runs on all three, and on Node 22.19 on Linux.

## Compatibility is mandatory by default

Clayton Web, deployed Workers, installed CLIs and stored data upgrade independently. A person may run last month's CLI
against today's relay, or keep a browser tab open across a deployment.

- Only an explicit instruction from the human user or maintainer to make a particular breaking change authorizes
  incompatibility. A request to refactor, simplify, upgrade or remove apparently unused code does not authorize it.
  AI agents must not invent an end-of-support decision.
- When a breaking change is explicitly required, limit it to the authorized contract and record the instruction,
  affected peers and data, rollout and recovery consequences in the pull request.
- Preserve accepted request formats, response meanings, defaults, error codes, WebSocket close codes and frame kinds.
  New fields, enum values or message kinds are not automatically compatible: check the released readers.
- Deploy compatible receivers before enabling new senders. Keep the old path usable during independent upgrades.
- Keep compatibility decisions in the owning protocol adapter, not scattered across views or callers.
- For a changed contract, provide integration or contract evidence for both mixed-version directions.

## Async operations

- Every asynchronous operation that waits on an external system must accept cancellation. Finite operations need a
  timeout; long-lived streams need connection and liveness deadlines.
- Propagate cancellation through every layer. Do not catch, translate or retry cancellation as an ordinary failure.
- Make resource ownership explicit. The code that acquires a connection, socket, process, pseudo-terminal, timer or lock
  must release it on success, failure and cancellation.
- Keep retries bounded, cancellable and limited to operations that are safe to repeat.

## Errors

- Failures that cross a package, port or protocol boundary use a typed error with a stable machine-readable code
  (`ClaytonError` and its subclasses, or the relay's `RelayError`).
- Branch on error codes or types, never on human-readable message text.
- Preserve the original cause when translating an error, and expose only sanitized messages across trust boundaries.
- Keep cancellation, timeout, retryable and terminal failures distinct.

## Documentation

- Documentation defines product intent, constraints and operational guidance. Do not maintain implementation maps,
  source-file inventories, or copies of protocol fields and state machines in Markdown. Let source organization,
  names, types and focused comments explain the implementation.
- When changing an existing documented constraint, update the document in the same pull request and call the change
  out in the pull request description.
- Write code, comments, commit messages, issues and pull requests in English. `README.zh-CN.md` is the only Chinese
  file; `pnpm check:no-chinese` enforces this.

## Delivery

- Deliver behavior as the smallest user-runnable vertical slice through input, logic and observable output.
- Describe each slice as: "After this, a user can ... and see ...". If that sentence is not concrete, narrow the slice.
- Start every behavior change with a failing Given-When-Then acceptance scenario through the first supported product
  boundary that can observe it, and implement only what it requires.
- Do not add unit tests by default. Add one only when the user explicitly requests unit-level coverage or a maintainer
  documents an exception for an invariant that cannot be exercised through a supported product boundary.
- Write end-to-end tests for happy paths only. Cover business logic with integration tests, and protocols and external
  boundaries with integration or contract tests. Do not test CI, linting, Git hooks or other repository scaffolding.
- Except for deterministic fake timers, mocks, spies, stubs, monkey patching, module replacement and canned request
  interceptors are prohibited. If a real dependency cannot be used safely or deterministically, inject a stateful fake
  through its production port. The real relay, CLI process and pseudo-terminal are cheap; use them.
- Tests involving time must use fake timers with an explicit system time. Real sleeps, polling delays and timing
  tolerances are prohibited; wait on observable events instead.
- Assert externally observable results, not private control flow or collaborator calls.
- Documentation-only and mechanical refactoring changes need no new tests when behavior is unchanged.

## Abstraction

### Server layers

Relay behavior flows inward through `http -> service -> storage -> schema`. Routes and the Durable Object class
translate and orchestrate requests, services own authorization and domain decisions, and storage owns persistence
through the authoritative Drizzle schema and query builder. Do not skip layers or move authorization into storage.
Do not issue raw SQL where the ORM can express the query. `pnpm check:architecture` enforces the layer rules.

- Prefer direct, local, linear code.
- Add an abstraction only for a real external boundary, a second real use case, or proven duplication.
- Do not add speculative extension points, generic frameworks or unused layers.

## Database schema

- Do not define foreign-key constraints. Enforce relationships and deletion behavior in application logic.
- Keep the authoritative Drizzle schema for each SQLite target in its own `schema/<target>` directory and its Drizzle
  configuration in the repository-level `drizzle/` directory.
- Generate migrations with the pinned Drizzle CLI (`pnpm db:generate:<target>`). Never write or edit migration SQL by
  hand. Committed migrations are immutable history.
- Durable Object code executes the committed `.sql` migrations through the generated module produced by
  `scripts/generate-sql-modules.ts`; do not embed table DDL in TypeScript.

## Verification

For routine local development, run `pnpm lint`, `pnpm typecheck` and only the related test suites. Use `pnpm ci:check`
locally only when diagnosing the combined CI validation.
