---
metadata:
  change-policy: >-
    Do not modify this Markdown file together with source code or other non-Markdown
    files. Submit changes in a separate documentation-only pull request for review
    and approval. The recommended reviewer is taowen-paraflow.
---

# Engineering Rules

These rules apply to the entire repository except `experiments/`, which holds archived
prototypes that are not built, tested, or deployed. Read [CONTRIBUTING.md](./docs/CONTRIBUTING.md)
before opening an issue or pull request, [TESTING.md](./docs/TESTING.md) for delivery and
testing guidance, and [SECURITY_MODEL.md](./docs/SECURITY_MODEL.md) for the security
constraints every change must preserve. Every code review must follow
[CODE_REVIEW.md](./docs/CODE_REVIEW.md).

## Repository setup

- Use the pinned Node and pnpm versions and install the locked workspace dependencies before building or testing.
- Never import, build, or deploy code from `experiments/`.

## Product

Clayton shares a terminal on a Linux host with the owner's browsers. The host runs
the Clayton daemon, which owns the shell and its PTY. The Clayton Worker relays
encrypted traffic between the daemon and browsers and enforces access; it never
sees terminal content or keystrokes. Production and isolated local development are
the supported environments. Local development must work without production
secrets or remote test environments.

A terminal grants arbitrary command execution as the host user. Treat every change
that touches access, pairing, encryption, the shell environment, or input handling
as security-sensitive.

## Trust Boundary

The daemon is the only authority allowed to approve side effects on the host.

- Treat every value received from a browser, the relay, a transport, configuration, or persisted state as untrusted input.
- Process untrusted input in this order: decode as `unknown`, validate its schema, normalize and resolve security-sensitive targets, authorize the requested capability and resolved target, execute, then record an audit event.
- Never let a relay assertion, prior validation result, or user-interface state bypass authorization at the execution boundary.
- The relay authorizes every connection and frame it forwards, but its decision is never sufficient on its own: the daemon independently authenticates the device through end-to-end cryptography before applying input.
- Never pass secrets to processes the daemon starts. Build child environments from an explicit allowlist.
- Never put credentials in URL paths or query strings. Use request headers or authenticated frames; secrets that must travel in a link go in the URL fragment.

## State Modeling

Make illegal states unrepresentable.

- Represent protocol and lifecycle states with discriminated unions, not combinations of optional fields or booleans.
- Give each variant exactly the data that is valid in that state, using `readonly` properties for state values.
- Handle state variants exhaustively so a new variant causes a compile-time failure at every incomplete decision point.
- Express state changes through explicit transition functions. Do not mutate fields into a different state.
- Do not use type assertions, `Partial`, or non-null assertions to bypass state invariants.

## Contracts

- Use `readonly` properties for protocol messages, domain values, and port interfaces.
- Declare callbacks and port operations as function properties, such as `readonly send: (message: Message) => Promise<void>`, so `strictFunctionTypes` checks their parameter variance.
- Define every wire message once, in `packages/protocol`, with a validating decoder. Peers import it; they do not redeclare message shapes.

## Compatibility is mandatory by default

Clayton Web, deployed Workers, host daemons, and stored data upgrade independently.
Preserve existing external contracts and behavior in both directions: new clients
with old servers or daemons, and old clients with new servers or daemons.

- Only an explicit instruction from the human user or maintainer to make a particular breaking change authorizes incompatibility. A request to refactor, simplify, or upgrade does not. AI agents must not invent an end-of-support decision.
- When a breaking change is explicitly required, limit it to the authorized contract and record the instruction, affected peers and data, rollout, and recovery consequences in the PR.
- Preserve accepted request formats, response meanings, defaults, error codes, and retry and idempotency guarantees. New fields, enum values, or message kinds are not automatically compatible: check the released readers. Silently ignoring an unknown operation is not successful execution.
- Enable a new operation or representation only after its support is established at the protocol boundary. Peers that omit a capability keep the existing behavior.
- Deploy compatible receivers before enabling new senders. Do not require a browser refresh, daemon upgrade, or synchronized deployment to preserve an existing supported operation.
- Keep compatibility decisions in the owning protocol adapter, not scattered across views or callers.
- For a changed contract, provide integration or contract evidence for both mixed-version directions using independently retained old contracts.

## Async Operations

- Every asynchronous operation that waits on an external system must accept cancellation. Finite operations need a timeout; long-lived streams need connection and liveness deadlines.
- Propagate cancellation through every layer. Do not catch, translate, or retry cancellation as an ordinary failure.
- Make resource ownership explicit. The code that acquires a connection, stream, process, PTY, lock, timer, or concurrency slot must release it on success, failure, and cancellation.
- Keep retries bounded, cancellable, and limited to operations that are safe to repeat.
- Bound every queue and buffer. Decide explicitly whether overflow drops, blocks, or fails.

## Errors

- Failures that cross a subsystem, port, or protocol boundary must use a typed error contract with a stable machine-readable code.
- Branch on error codes or types, never on human-readable message text.
- Preserve the original cause when translating an error, and expose only sanitized messages across trust boundaries.
- Keep cancellation, timeout, retryable, and terminal failures distinct.

## Documentation changes

- Every Markdown file except the repository's root `README.md` must include `metadata.change-policy` in its YAML frontmatter, stating that changes require a separate documentation-only PR for review and approval. The root README is the GitHub landing page and stays free of frontmatter, but the same documentation-only rule applies to it.
- Change Markdown files in documentation-only pull requests, separate from code, configuration, dependencies, and submodule updates. This includes additions, deletions, and renames of `.md`, `.markdown`, and `.mdx` files.
- Review by `taowen-paraflow` is recommended for Markdown changes, not required.
- Documentation defines product intent, constraints, and operational guidance. Do not maintain implementation maps, source-file inventories, or copies of protocol fields and state machines in Markdown. Make source organization, names, types, and focused inline comments explain the implementation.
- When changing an existing documented constraint, propose that change separately before implementing behavior that depends on it.

## Delivery

- Deliver behavior as the smallest user-runnable vertical slice through input, logic, and observable output.
- Describe each behavior slice as: "After this, a user can ... and see ..." If that sentence is not concrete, narrow the slice.
- Start every behavior change with a failing Given-When-Then acceptance scenario that proves the user-visible slice through the first supported product boundary that can observe it. Implement only what it requires.
- Do not add unit tests by default. Add one only when the user explicitly requests unit-level coverage or a maintainer documents an exception for an invariant that cannot be exercised through a supported product boundary.
- Only write end-to-end tests for happy paths. Business logic must be covered by integration tests, while protocols and external boundaries use integration or contract tests. Do not test CI, linting, Git hooks, build tooling, dependency configuration, or other repository scaffolding.
- Web integration tests exercise user behavior through visible controls and must not access stores directly. They render the complete application. Prefer accessible roles, names, labels, and visible text; use shared `data-testid.ts` constants only when no stable semantic selector exists. Worker integration tests enter through their production HTTP, WebSocket, or Durable Object boundary. Daemon tests run a real PTY and a real shell.
- Except for deterministic fake timers, mocks, spies, stubs, monkey patching, module replacement, and canned request interceptors are prohibited. If a real external dependency cannot be used safely or deterministically, inject a stateful fake through its production port.
- Tests involving time must use fake timers with an explicit system time. Tests must not use real sleeps, wall-clock time, polling delays, or timing tolerances.
- Assert externally observable results, not private control flow, collaborator calls, or implementation details.
- Documentation-only and mechanical refactoring changes do not require new tests when behavior is unchanged.

## Abstraction

### Server layers

Server behavior flows inward through `http/do -> service -> storage -> database`. HTTP routes and Durable Objects translate and orchestrate requests, services own domain validation and transformations, storage owns persistence through the authoritative Drizzle schema and ORM query builder, and gateways communicate with external services. Do not skip layers or move domain or protocol decisions into storage. Do not issue raw SQL strings where the ORM can express the query.

- Prefer direct, local, linear code.
- Add an abstraction only for a real external boundary, a second real use case, or proven duplication.
- Do not add speculative extension points, generic frameworks, or unused layers.

## Database schema

- Do not define foreign-key constraints. Enforce relationships and deletion behavior explicitly in application logic.
- Keep the authoritative Drizzle schema for each SQLite target in its own `schema/<target>` directory. Never place one target's tables in another target's schema.
- Keep Drizzle configuration in the repository-level `drizzle/` directory and generate each target's migrations into `migrations/<target>`.
- Generate schema migrations with the repository's pinned Drizzle CLI. Never create or edit migration SQL manually.
- Durable Object runtime code must execute committed `.sql` migrations generated for its target; do not embed application-table DDL in TypeScript. Where the build cannot import SQL, use a committed code-generation script that copies the SQL verbatim into a gitignored module.
- Treat committed migration files as immutable history.

## Verification

For routine local development, run `pnpm lint`, `pnpm typecheck`, and only the
related test cases. Use `pnpm ci:check` locally only when diagnosing the combined
CI validation.
