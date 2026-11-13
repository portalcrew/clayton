# Web Architecture Rules

These rules apply to `packages/web`. Repository-wide rules in the root `AGENTS.md` also apply.

## View-model-driven UI

- Put business workflows, asynchronous operations, validation, state transitions, derived business data and
  user-facing failure mapping in `src/view-models`.
- Model workflow state as readonly discriminated unions. Keep invalid combinations unrepresentable and handle variants
  exhaustively.
- Use Zustand vanilla `createStore` factories in the view-model layer. Keep each store scoped to one cohesive workflow.
- Do not implement view-models as custom React hooks. Views receive a store and subscribe with Zustand's `useStore`.
- Do not call `store.subscribe(...)`. State transitions go through explicit store actions; React reads state with
  `useStore`. `pnpm check:store-subscribe` enforces this.
- Store factories are pure construction: no subscriptions, listeners, timers or requests while creating a store.
  Effects start from explicit lifecycle actions (such as `open`) and stop explicitly (such as `close`).
- Route loaders create route-scoped stores and start their lifecycle; the route's `onLeave` ends it.
- Store actions that perform external work own an `AbortController`, propagate cancellation, and do not publish state
  after cancellation.

## Components and views

### Components

- `src/components` holds pure UI. Components render what they receive and wire interaction callbacks.
- React hooks are allowed in components. Components may own DOM-ephemeral state and DOM resources, such as an xterm.js
  instance, observers, listeners and focus, and must release them when unmounted.
- Components must not import `src/views`, `src/view-models` or `src/services` at runtime; type-only imports of
  view-model contracts are allowed. `pnpm check:architecture` enforces this.

### Views

- `src/views` holds business UI: rendering, routing and event wiring. Views consume readonly view-model state and invoke
  store actions.
- React hooks other than `useStore`, `useRouter` and `useLoaderData` are forbidden in views. `pnpm check:view-hooks`
  enforces this.
- The application renders under React StrictMode, which replays mounts in development. Every bind/unbind handler must
  leave observable behavior unchanged when setup, cleanup and setup run again.

## Terminal

- The host, not the browser, decides the terminal's size. The browser reports the size that would fill its screen and
  draws at the size the host announces.
- Terminal bytes go straight from the view-model to the bound terminal sink. Do not put terminal output into React
  state.
- Phones lack keys that terminal programs need. Keep the key bar's keys reachable without moving focus away from the
  terminal.

## Testing

- Integration tests bootstrap and render the entire application through `assembleClayton`, enter through a URL, and
  exercise user behavior through visible controls. Direct access to stores and rendering individual components or
  views are forbidden.
- Use the real application, router, stores, API client and a real local relay from `@clayton/test-support`. Do not fake
  the API transport, replace modules or define request mocks.
- Prefer accessible roles, names, labels and visible text. Use constants from `data-testid.ts` only when an element has
  no stable semantic selector.
- Behavior that depends on real terminal rendering (xterm.js measurement, keyboard input into the terminal) is covered
  by the Playwright journeys in `packages/e2e`.
