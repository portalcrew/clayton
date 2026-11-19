<div align="center">

# Clayton

**English** · [简体中文](README.zh-CN.md)

### Step away from your desk. Keep work moving.

Continue Claude Code, Codex, or any terminal program from any browser.

[Get connected](#one-prompt-then-pick-up-your-phone) · [Usage guide](docs/GUIDE.md) · [Contribute](docs/CONTRIBUTING.md)

</div>

Your agent is working in a terminal on your computer. Clayton puts that terminal on your phone, tablet, or another
screen, so you can check in and give the next instruction wherever you are.

Clayton is the sibling of [Morty](https://github.com/portalcrew/morty), with the same goal. Morty shows supported
agents as a chat; Clayton streams the terminal itself, so it works with any agent or terminal program.

## Stay in the loop

- **See work as it happens.** The real terminal, live, with its colors and full-screen programs intact. Claude Code
  and other programs that report their status show when they are working, done, or waiting for you.
- **Keep things moving.** Write in a compose box with your phone's keyboard, input method, or voice, and tap Esc, Tab,
  Ctrl-C, or the arrows from a key bar. Move files in and out with **Files**.
- **Switch screens, keep the context.** Open several terminals, watch them from several devices at once, and pick up
  at your desk where you left off.

## Your agent. Your setup.

Your projects, tools, and signed-in agent stay on your Linux, macOS, or Windows machine. Clayton gives you a browser
window into its terminals. Share access with a person or an AI agent when you want, and revoke it when you're done.

## One prompt. Then pick up your phone.

Open your Clayton site and copy the setup prompt, or paste this into your AI agent:

```text
Fetch https://<your-clayton-origin>/doc/setup.md and complete the Clayton setup for me.
You may install missing prerequisites and share this computer.
```

Open the link it returns, or scan the QR code on your phone. No mobile app required.

Prefer the command line? Share this computer and start a program in one step:

```sh
npx @portalcrew/clayton@latest share --relay https://<your-clayton-origin> -- claude
```

## What you need

- **Node.js 22.19+ (22.x) or 24.20+ (24.x)** on the computer
- The computer **awake and online**. Clayton is a window into your own machine, not a cloud sandbox.

## Stopping Clayton

`npx @portalcrew/clayton@latest stop` stops the background host and ends the programs running in its terminals.
`npx @portalcrew/clayton@latest revoke-all-access` ends every link and device that has access.

## Your data

- **End-to-end encrypted.** Terminal contents and file transfers are encrypted between your computer and your
  browsers. The relay forwards ciphertext and keeps no copy; it still sees routing metadata.
- **Your computer's identity stays on your computer,** in a file only your account can read.
- **Treat a sharing link like a password.** Whoever opens it can type into your terminals.

See [SECURITY.md](SECURITY.md) for the full trust model and the [usage guide](docs/GUIDE.md) for access terms and
known limitations.

## Security

Found a vulnerability? Please report it privately; see [SECURITY.md](SECURITY.md). Don't open a public issue for a
security problem.

---

Clayton owns its CLI, browser application, and relay in this repository.

[Contributing](docs/CONTRIBUTING.md) · [Testing](docs/TESTING.md) · [Usage guide](docs/GUIDE.md) ·
[Glossary](docs/GLOSSARY.md) · [Security](SECURITY.md)

## License

[MIT License](LICENSE).
