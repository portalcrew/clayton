# Use a shared Clayton terminal

A person shared a terminal with you through Clayton. It runs on their own computer, as their operating-system
account: whatever you type there runs with their permissions. Only do the work they asked for, in the terminal they
shared. If the terminal is not shared right now, tell them; do not try to start it.

The sharing link, its fragment, and the access you get from it are secrets. Never print, log, commit, or forward
them. The fragment holds the terminal's encryption secret; it stays on your machine and is never sent to Clayton.

## Get the helper

Use Node.js 24. Save the complete fenced script below as a private local file named `clayton-agent.mjs`. It is the same
encrypted protocol implementation Clayton's browser application uses, bundled into one file; it needs no package
installation and talks only to the Clayton origin in the link.

```js clayton-agent
{{AGENT_HELPER}}
```

## Join once

Join with the one-time link, then store the returned access in a private file (for example with mode `0600`). A link
works once, within 10 minutes of being shared; if joining reports `sharing_link_invalid`, ask the person for a new
link. The person sees you in their device list with the label you give and can disconnect you at any time.

```js
import { joinTerminal } from "./clayton-agent.mjs";
const access = await joinTerminal({ link, label: "Codex agent · Linux" });
// Persist `access` privately. It is as secret as the link.
```

## Read and type

Every call opens the terminal, does one thing, and closes it again, so you can run each step as a separate process.

```js
import { interact } from "./clayton-agent.mjs";

// Read the screen.
const { screen } = await interact({ access });

// Type a command and press Enter; returns once the output settles for a second.
const result = await interact({ access, text: "ls -la", keys: ["enter"] });

// Wait until specific text appears after your input, for up to two minutes.
await interact({ access, text: "npm test", keys: ["enter"], waitFor: { text: "passing" }, timeoutMilliseconds: 120000 });

// Answer a full-screen program such as Claude Code: move, confirm, or interrupt.
await interact({ access, keys: ["down", "enter"] });
await interact({ access, keys: ["escape"] });
```

`interact` returns `{ screen, waited, exitCode }`:

- `screen` is `{ title, cols, rows, cursor: { row, col }, lines }`, one string per visible row.
- `waited` is `text-appeared`, `output-settled`, `timed-out`, or `not-waited`. A timeout is not an error; read the
  screen and decide.
- `exitCode` is the shared program's exit code once it has exited, otherwise `null`.

Keys: `enter`, `tab`, `shift-tab`, `escape`, `backspace`, `up`, `down`, `left`, `right`, `ctrl-c`, `ctrl-d`,
`ctrl-z`. `waitFor.text` only counts output that arrives after your input; pick text the command prints but the
command line itself does not contain. You never change the terminal's size: you see it at the size the people using it
chose.

## Leave

When the work is done, or the person asks, leave. Your access ends and the device list no longer shows you.

```js
import { leaveTerminal } from "./clayton-agent.mjs";
await leaveTerminal({ access });
```

## Errors

Errors carry a machine-readable `code`; branch on it, never on the message.

- `invalid_link`: not a Clayton sharing link. Ask for the link exactly as shared.
- `sharing_link_invalid`: the link was used, expired, or revoked. Ask for a new link.
- `access_ended` or `unauthorized`: your access expired or someone disconnected you. Stop, and tell the person.
- `host_offline`: the terminal stayed unshared for the whole timeout. Tell the person.
- `connection_lost` or `operation_timed_out`: retry the same call once, then tell the person.

## Contracts

The helper owns encryption and transport; do not send terminal contents or the link's fragment to Clayton yourself.
For reference, the HTTP API is described by the [OpenAPI document](./api/openapi.json) and the encrypted terminal
WebSocket by the [AsyncAPI document](./api/asyncapi.json).
