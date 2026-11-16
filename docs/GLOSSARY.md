# Clayton glossary

This glossary describes Clayton's concepts and their authorization and ownership boundaries. For user-facing behavior,
start with the [usage guide](GUIDE.md).

## How the main concepts relate

A person runs `npx @portalcrew/clayton@latest share` on a Linux, macOS or Windows **Computer**. It starts a **shared terminal** and prints a **sharing link**.
Opening the link makes the browser a **device** of that Computer. The device opens a **viewer channel** through the
**relay** to the **host**, the background process `npx @portalcrew/clayton@latest share` starts. Everything inside the channel is end-to-end encrypted.

## Computer

One Clayton installation on an operating-system account, identified by a random Computer ID. It owns a **Computer credential**,
which authorizes sharing and revocation, and an **encryption secret**, which never leaves the Computer except inside
sharing link fragments. Both live in the local identity file for that relay; an installation that shares through
several relays is one Computer on each. Access to one Computer never grants access to another.

## Host

The background process `npx @portalcrew/clayton@latest share` starts, one per installation. It runs one command in a pseudo-terminal, keeps
a headless copy of the screen for snapshots, holds one WebSocket to the relay, and serves local windows that
`npx @portalcrew/clayton@latest attach`. `clayton` commands reach it through a local control endpoint only the same account can use. At most one host per
Computer is connected; a newer one replaces the older.

## Shared terminal

The pseudo-terminal the host runs. Its size follows whichever client was active most recently, the local terminal or a
viewer. When its command exits, viewers are told, and sharing stops.

## Sharing link

A browser URL whose fragment carries a single-use **sharing ticket** and the encryption secret. It admits one device,
once, within 10 minutes, for the **access term** chosen when sharing (`1h`, `1d`, `7d` or `30d`).

## Device

A browser that joined through a sharing link. It holds a **device credential** and the encryption secret in its local
storage until its access term ends, a device disconnects it, the owner revokes all access, or the storage is cleared.
A device with access can share links of its own, which never grant access beyond its own term, and can disconnect any
device. The device list shows how each browser described itself and the city and country it joined from.

## Connection ticket

A single-use ticket, valid for one minute, that a device exchanges its credential for just before opening a viewer
WebSocket. It keeps the long-lived device credential out of WebSocket URLs.

## Viewer channel

One browser tab's encrypted conversation with the host, named by a random channel ID the viewer picks. The viewer says
`hello`, the host answers with a fresh challenge, and the viewer echoes it in `ready`; only then does the host send a
snapshot and accept input. A channel that fails any check is rejected, and a channel ID is never accepted twice by the
same host.

## Relay

The Clayton Worker and its per-Computer Durable Object. It authenticates hosts, devices and tickets, enforces access
terms and revocation, and forwards encrypted boxes between the host and viewers. It sees routing metadata, never
terminal contents.

## Revoke all access

`npx @portalcrew/clayton@latest revoke-all-access` replaces the Computer credential and encryption secret, ends every device and unused
sharing link, and disconnects every viewer and the running host.
