# Set up Clayton

Share this computer's terminal so the user can open it, live, from their phone or another computer, and type into
it. If the user asked for this in the middle of other work, pause that work and complete only this setup in the current
session.

Clayton origin: {{ORIGIN}}

## Run

1. Identify the actual operating system, current shell and original working directory. Clayton runs on Linux, macOS, and
   Windows 10 1809 or later. Keep Node, Clayton and the working directory in the same
   operating system: WSL is Linux; do not mix its executables or paths with native Windows ones.
2. Ensure Node.js 22.19+ or 24.20+ and npm (including npx) are installed. Do not install Clayton globally.
3. Run Clayton from npm with `npx --yes @portalcrew/clayton@latest` for every command below. Do not use a globally
   installed `clayton`, a local package archive or a separate setup script. npx installs and runs Clayton in one step:
   if a command exits without printing a JSON line, npx could not install or start Clayton, so report its output and
   stop.
4. Run this command with real values and shell-appropriate quoting. Use the original absolute working directory.

```text
npx --yes @portalcrew/clayton@latest setup --relay {{ORIGIN}} --cwd <absolute-current-working-directory>
```

The terminal runs the user's shell in that directory, where they can start any program, such as `claude --continue`
to continue a Claude Code conversation there. Only when the user names a program to share instead, add it after
`--`, for example `-- claude`. The device that opens the link keeps access for one day; only when the user asks for a
different period, add `--term 1h`, `--term 7d` or `--term 30d`. Nothing longer than 30 days is available.

The command starts Clayton's background host, which keeps the terminal running after the command returns, and prints
one JSON line. This computer shares one terminal at a time: when one is already shared, the command returns a new
link to that same terminal and starts nothing.

The CLI keeps this computer's Clayton identity in the operating system's per-user local state directory, readable
only by the user. Do not read, copy, back up or edit it, and never put credentials in command arguments or output.

## Finish

On success the line is:

```json
{"status":"ready","url":"<link>","expiresAt":"<ISO time>","accessExpiresAt":"<ISO time>","qrPath":"<png path or null>","terminal":{"command":"<command>","cwd":"<directory>","started":true}}
```

Return the exact `url` as a clickable link. When `qrPath` is present and you can show images inline, display that
PNG too; otherwise give only the link and leave the path out. The image holds the same secret link, so never upload or
copy it elsewhere. Never open, preview or fetch the URL
yourself: it works once, and opening it would spend it.

Tell the user, in their language: **Open this link or scan the QR code within 10 minutes. It works on one device
only; that device keeps access until <`accessExpiresAt` in the user's time zone; when you do not know it, in this
computer's time zone, named>. Anyone with the link can type into
this terminal, so treat it like a password. The terminal keeps running on this computer; keep the computer on and
online.**

When `terminal.started` is false, also say that the link opens the terminal already shared, running
`terminal.command` in `terminal.cwd`. To share a fresh one instead, `npx --yes @portalcrew/clayton@latest stop` ends that terminal and the program
in it; run it only after the user explicitly agrees, then run setup again.

When `notice` is present, tell the user its content: it reports something that changed, such as earlier links having
stopped working.

Also tell the user, in their language: **To revoke every link and device shared from this computer later, come back
and tell me: "Revoke all Clayton access from this computer."** Include this reminder whenever you deliver a new link.

## Errors

On failure the line is `{"status":"error","error":{"code":"<code>","message":"<message>"}}` and the command exits
with code 1. Branch on `code`, not the message.

- `shared_through_another_relay`: this computer already shares a terminal through another Clayton origin. Tell the
  user; `npx --yes @portalcrew/clayton@latest stop` ends it, but only run it after the user explicitly agrees.
- `invalid_cwd`: pass the original working directory as an absolute path.
- `host_not_started` or `host_not_stopped`: run `npx --yes @portalcrew/clayton@latest logs` and report what it says.
- `network_unavailable` or `operation_timed_out`: check the connection to {{ORIGIN}}, then retry once.
- Anything else: report the message.

## Later requests

Run these as the same operating-system user on the same computer as setup, using the same npm command prefix.

- **Revoke all access**: when the user asks to revoke everything shared from this computer, run
  `npx --yes @portalcrew/clayton@latest revoke-all-access`. It ends every device and unused link on every Clayton origin this computer shared
  through, and replaces this computer's credentials. The terminal keeps running unshared; run setup again for a new
  link.
- **Status**: `npx --yes @portalcrew/clayton@latest status --json` reports whether the background host runs and what it shares.
- **Stop**: `npx --yes @portalcrew/clayton@latest stop` ends the shared terminal and the program in it. Run it only when the user asks.
- **Update**: `npx --yes @portalcrew/clayton@latest restart` restarts the background host from the invoked release, which also ends the shared
  terminal. Run it only when the user asks.
