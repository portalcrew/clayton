# clayton

Remote access to Linux terminal TUIs from any browser, relayed through a Cloudflare Durable Object.

## What it is

Clayton is to the terminal what [Morty](https://github.com/portalcrew/morty) is to agent
conversations. Morty puts Codex, Claude Code, and Pi conversations in your browser. Clayton
streams the terminal itself: you see the full-screen TUI exactly as it is drawn on the Linux
machine, and you can type into it, from your phone, tablet, or another computer.

The main use case is coding agents that run in the terminal, such as the Claude Code TUI.
Start a session on a Linux machine, step away, and keep watching and steering it from wherever
you are.

## Goals

- **The real terminal, not a re-rendering.** Stream the PTY output of a Linux terminal session
  to the browser and render it with a terminal emulator, so any TUI (Claude Code, vim, htop,
  tmux, ...) looks and behaves as it does locally.
- **Full interaction.** Send keystrokes, control keys, paste, and resize events back to the
  session, with input that works on mobile keyboards.
- **One live session, many screens.** Several browsers can attach to the same session at once.
  Leaving and reconnecting does not stop the program running in the terminal.
- **No inbound ports.** The Linux machine and the browser both connect out to a relay on a
  Cloudflare Durable Object, so it works behind NAT and firewalls without port forwarding.
- **Access you control.** Pair a machine, share access when you want someone else to join,
  and revoke it when you're done.

## Non-goals

- macOS or Windows desktop or terminal sharing.
- Graphical desktop (GUI) remote access. Clayton is terminal only.
- A cloud sandbox. Clayton is a window into a terminal running on your own Linux machine; when
  that machine is off or offline, the session is unavailable.
