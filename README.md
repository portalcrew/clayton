<div align="center">

# Clayton

**English** · [简体中文](README.zh-CN.md)

### Keep your terminal within reach.

Open a Claude Code session, or any terminal program, from your phone or another computer.

</div>

Your coding agent is working in a terminal on your Linux, macOS or Windows machine. Clayton puts that exact terminal in your browser, so
you can check in, answer a prompt and give the next instruction wherever you are, then pick up at your desk where you
left off.

Clayton is to the terminal what [Morty](https://github.com/portalcrew/morty) is to agent conversations. Morty
re-renders a conversation as a chat; Clayton streams the terminal itself. Any full-screen terminal program works:
Claude Code, Codex, vim, htop, a plain shell.

Use **Files** in the terminal toolbar to browse this computer, upload files, copy their paths and download them to your browser. File transfers are end-to-end encrypted and never type into the terminal.

## How it works

Run `npx @portalcrew/clayton@latest start --relay https://<your-clayton-origin>` for a private computer link.
Open it and choose **New terminal** to start any of the installed shells Clayton detects. You can switch between
terminals while they keep running. Use **Share computer** to give a person or agent access to the workspace.

To share the computer and start a specific program from the command line, use:

```sh
npx @portalcrew/clayton@latest share --relay https://<your-clayton-origin> -- claude
```

1. `npx @portalcrew/clayton@latest share` runs the command in a terminal on your machine, kept by a background host, and prints a link and a
   QR code. The terminal keeps running when you close the window; `npx @portalcrew/clayton@latest attach` opens it again.
2. Open the link on your phone or another computer. You see the same terminal, live, and can type into it.
3. Keep using it from either screen. The terminal follows the size of whichever screen you used last.

Or ask your AI agent: "Read https://<your-clayton-origin>/doc/setup.md and set up Clayton." It runs `npx @portalcrew/clayton@latest setup`
and hands you the link.

See the [usage guide](docs/GUIDE.md) for access terms, revocation and known limitations.

## What it does

- **The real terminal, not a re-rendering.** The browser draws the terminal's own output with xterm.js, so colors,
  cursor movement and full-screen programs look the way they do locally.
- **Full interaction.** Type, paste, and use a key bar for Esc, Tab, Shift+Tab, Ctrl-C and the arrow keys that phone
  keyboards lack. A compose box lets you write with your phone's keyboard, input methods and voice, then send it in one
  go.
- **Know when you are needed.** Programs that report their status, such as Claude Code, show whether they are working,
  done, or waiting for your permission.
- **One live terminal, many screens.** Several devices can watch and type at once. A device that joins later starts
  from the current screen. Dropped connections reconnect on their own.
- **No inbound ports.** Your machine and your browser both connect out to a relay on a Cloudflare Durable Object, so it
  works behind NAT and firewalls.
- **Access you control.** A sharing link works once, on one device, within 10 minutes. Devices keep access for a term
  you choose. Invite another person from the computer workspace.
  `npx @portalcrew/clayton@latest revoke-all-access` revokes all invitations and device access and ends the open terminals.
- **Hand off to an AI agent.** Share with an agent, and it gets a guide, an encrypted helper, and OpenAPI and AsyncAPI
  contracts to open or create terminals and run commands in them. You can watch those terminals live.

## Your data

- **Terminal contents are end-to-end encrypted.** Your machine and your browsers hold the key. The relay forwards
  ciphertext and keeps no copy. It still sees routing metadata, such as when devices connect and how much data flows.
- **Your machine's identity stays on your machine,** in a file only your account can read.
- **Treat a sharing link like a password.** Whoever opens it can type into your terminal.

See [SECURITY.md](SECURITY.md) for the full trust model.

## Non-goals

- Graphical desktop sharing.
- A cloud sandbox. Clayton is a window into a terminal on your own machine; when the machine is off or offline, there
  is nothing to open.

## Repository

Clayton's CLI, browser application and relay live in this pnpm workspace:

| Package | Role |
| --- | --- |
| `packages/cli` | `clayton` command: runs the shared terminal on Linux, macOS and Windows |
| `packages/web` | Clayton Web: the browser terminal |
| `packages/worker` | Cloudflare Worker and the per-computer relay Durable Object |
| `packages/client` | Protocol contracts, end-to-end encryption and the viewer client |
| `packages/e2e` | Browser journeys with Playwright |

[Contributing](docs/CONTRIBUTING.md) · [Testing](docs/TESTING.md) · [Usage guide](docs/GUIDE.md) ·
[Glossary](docs/GLOSSARY.md) · [Security](SECURITY.md)

## Security

Found a vulnerability? Please report it privately; see [SECURITY.md](SECURITY.md). Don't open a public issue for a
security problem.

## License

[MIT License](LICENSE).
