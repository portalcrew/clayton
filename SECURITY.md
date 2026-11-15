# Security Policy

Clayton gives a browser a window into a terminal running on someone's own Linux, macOS or Windows machine. A terminal is a shell: anyone
who can type into it can do whatever its operating-system account can do. Pairing, sharing links, revocation and the
encrypted channel are the parts of that path most worth scrutiny, and we would rather hear about a problem from you
than from an incident.

## Reporting a vulnerability

**Please do not open a public issue for a security problem.**

Report it privately through GitHub: open this repository's **Security** tab and choose **Report a vulnerability**.
Only the maintainers can see the report.

Helpful things to include:

- what an attacker can do, and what they need in order to do it
- the smallest reproduction you have, and whether the shared terminal was running at the time
- the affected commit or version of the CLI and the deployed Clayton origin
- any sharing link, device, or revocation step that is part of the path

Please do not include live credentials, sharing links, or terminal contents in a report. Describe where they appear
instead.

## What to expect

- We acknowledge a report within **3 business days**.
- We send an initial assessment, including whether we consider it in scope, within **10 business days**.
- We keep you updated while a fix is in progress, and we credit you in the advisory unless you ask us not to.

## Trust model

Clayton is designed for one person reaching their own terminal. Knowing what it trusts by design helps separate a
vulnerability from intended behavior.

- **A device with access controls the terminal.** Whoever opens an unused sharing link, or holds a device that joined
  through one, can read the shared terminal and type into it for the access term chosen when sharing (1 hour to 30 days;
  a day by default). If the shared program is a shell or a coding agent, that means running commands as the account
  that ran `clayton share`.
- **A device with access can share it.** From the browser, a device can create a sharing link for another person.
  The new device's access never outlasts the sharer's, and a link a device shared stops working once that device's
  access ends. Any device with access can see every device that has access and disconnect any of them, including
  itself; disconnecting closes that device's terminal connections at once. Only `clayton revoke-all-access` on the
  computer ends all access.
- **An AI agent is a device too.** Sharing with an AI agent produces the same one-time link, wrapped in instructions
  that point the agent to `/doc/agent.md`. The agent joins as a device under the label it chooses, appears in the
  device list, and can be disconnected like any other. It reads and types at the size the people using the terminal
  chose, never changing it. Whatever the agent types runs as the account that ran `clayton share`.
- **A sharing link works once.** It admits one device, once, within 10 minutes. The link's fragment carries the
  one-time ticket and the encryption secret; browsers do not send fragments to servers. After opening a link, Clayton
  Web removes the fragment from the address bar.
- **The computer's credential stays on the computer.** On Linux, `clayton share` stores this computer's identity, one
  file per relay it has shared through, under `$XDG_STATE_HOME/clayton/v1/identities` (or
  `~/.local/state/clayton/v1/identities`), in directories readable only by the account that created them, with the
  file mode `0600`, and refuses a file another account could read. Concurrent first starts settle on one identity per
  relay, so revocation always reaches every shared terminal. On macOS the same protection applies under
  `~/Library/Application Support/Clayton/v1`. On Windows it is
  in `%LOCALAPPDATA%\Clayton\v1`, protected by that per-user directory's access control list. The relay stores only digests of credentials and tickets.
- **A stolen computer credential stops working, and using it is caught.** The background host replaces the
  credential with one it generates each time it starts sharing and every 24 hours after, saving the new one before
  asking the relay, so an interruption is finished rather than repeated. The relay remembers the credential each
  rotation replaced. Anyone presenting it again, other than the host finishing that same rotation, means two parties
  hold the computer's credential and the relay cannot tell which is the owner: it ends every device and sharing link,
  disconnects every socket, and locks the Computer for good. The CLI then registers a new Computer on the next share.
  A credential replaced by `revoke-all-access` is simply refused, so an old copy cannot be used to lock the owner out
  after a revocation. Rotation and revocation run one at a time in the host, so the host never presents a credential
  it has just replaced.
- **`clayton setup` writes the link's QR code to the state directory.** The PNG holds the whole link, encryption
  secret included, so it is written readable only by your account and replaced by the next setup.
- **Only your account can control the background host.** `clayton` commands reach the host through a Unix socket in a
  directory only your account may open, or on Windows a named pipe whose name derives from a secret in your state
  directory, so another account cannot create it first. Every request also carries that secret, compared in constant
  time. A local window attached with `clayton attach` uses the same endpoint and is not encrypted, because it never
  leaves the computer.
- **Viewers learn promptly when the terminal is gone.** The host sends a heartbeat every 20 seconds; the relay
  closes a host connection it has not heard from for 35 seconds and tells every viewer the terminal is offline.
- **Terminal contents are end-to-end encrypted.** The CLI and authorized browsers derive an AES-256-GCM key from a
  per-computer secret that never reaches the relay. Each viewer has its own channel; every box is bound to the
  computer, channel, direction and sequence number, and a fresh challenge from the host must be answered before the host
  accepts input. The relay cannot read, alter, reorder, replay or redirect terminal traffic without detection.
- **What E2EE does not protect.**
  - **A relay that serves malicious code.** Clayton Web, and the helper `/doc/agent.md` gives an AI agent, are served
    by the same Worker that relays traffic. A compromised deployment could serve code that reads the secret.
  - **Exposure of the secret.** One secret per computer is shared by every authorized device. Someone who obtains it
    and can observe relay traffic can read terminal contents.
  - **Ending one device's access.** Access expiry or disconnecting a device stops the relay from serving it but does
    not change the secret. `clayton revoke-all-access` replaces the computer's credential and encryption secret, ends every device and
    unused sharing link, and disconnects every viewer at once. It saves the next credential before
    asking the relay, so a revocation interrupted at any point is finished by running it again (or by the next
    `clayton share`), and the computer never loses its own access.
  - **Metadata.** The relay sees which computer and channel traffic belongs to, frame sizes and timing, and when devices
    join. For the device list it keeps the label each browser gives itself (such as "Mac · Chrome"; any browser can
    claim any label) and the city and country Cloudflare locates it in when it joins. It never stores IP addresses.

A path that gives someone access to a terminal they were never given, or keeps access after it was revoked or expired,
is in scope. Using access that was given, including running commands in the shared terminal, is not.

## Scope

In scope:

- this repository: the CLI, Clayton Web, the Worker and its relay
- deployed Clayton origins operated by the maintainers
- pairing, sharing links, access expiry and revocation, and the encrypted terminal channel

Generally out of scope:

- findings that require an already-compromised machine, or an attacker who already controls the account that ran
  `clayton share`
- a person choosing to share a link with someone else
- missing hardening with no demonstrated impact, and automated scanner output without a working exploitation path
- denial of service through traffic volume

## Testing against your own setup

Test against terminals and deployments you control. Run your own relay locally with the instructions in
[CONTRIBUTING.md](docs/CONTRIBUTING.md). Do not attempt to reach other people's terminals, and do not run tests that
degrade a service for other people. If a test accidentally gives you access to something that is not yours, stop, and
tell us what happened in the report.
