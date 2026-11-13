---
metadata:
  change-policy: >-
    Do not modify this Markdown file together with source code or other non-Markdown
    files. Submit changes in a separate documentation-only pull request for review
    and approval. The recommended reviewer is taowen-paraflow.
---

# Security Model

Clayton gives a browser an interactive shell on a Linux host. Anyone who can send
input to that shell can run any command as the host user. This document states
the guarantees Clayton must keep. Changing any of them requires a separate
documentation pull request before the implementation changes.

## Parties

- **Host daemon.** Runs on the Linux host as the user who set it up. It owns the
  shell, its PTY, the host's long-term encryption key, and the list of devices it
  trusts. It is the only party that may apply input to the shell.
- **Owner.** The person at the host who runs `clayton setup`. Owner operations are
  made with a local credential that never leaves the host.
- **Device.** A browser that was granted access through a link. Each device has
  its own credential and its own encryption key.
- **Relay.** The Clayton Worker and its Durable Objects on Cloudflare. It routes
  traffic and enforces access, but it is not trusted with terminal content: a
  compromised relay must not be able to read or forge terminal input or output.

## Threats in scope

- Someone who obtains a device link after it was used, a revoked device, or an
  expired device.
- Someone who holds a valid device credential and tries to act as the host.
- A relay, Cloudflare account, or network path that is curious or actively
  malicious toward terminal content.
- Other websites a device's user visits.
- Other local users on the host.

## Guarantees

1. **Separate host and device identities.** The host daemon authenticates with a
   credential that no browser ever receives, and the relay accepts it only on the
   host connection. The daemon credential changes on every connection; if an
   already-replaced credential is presented again, the relay treats the host as
   cloned and revokes it.
2. **No usable secrets at rest on the relay.** The relay stores only hashes of
   credentials and link codes.
3. **Deliberate, bounded device access.** A device gains access only by opening a
   single-use link within 10 minutes of its creation. Access lasts for the term
   chosen when the link was made (1 hour, 1 day, 7 days, or 30 days) and never
   longer than the access of whoever made the link.
4. **Revocation takes effect immediately.** Ending a device's access closes its
   open connections promptly, and the host stops accepting that device's key, so
   the device cannot decrypt anything sent afterwards. Revoking all access also
   rotates the owner credential.
5. **End-to-end encryption.** Terminal input, output, snapshots, and resize events
   are encrypted between the host daemon and each device. The relay cannot read
   them, cannot forge them, cannot replay or reorder them, and cannot impersonate
   the host to a device or a device to the host. The relay can see host and
   device identifiers, message sizes, and timing.
6. **Pinned keys.** A device learns the host's public key from the link it opened,
   not from the relay. The host learns a device's public key only together with
   proof that the device holds the secret from the link it opened.
7. **Credentials stay out of URLs.** Credentials never appear in URL paths or query
   strings. Links carry secrets only in the URL fragment, which browsers do not
   send to servers.
8. **Browser hardening.** The relay accepts browser connections only from allowed
   origins. Pages forbid framing and restrict script sources.
9. **Least-surprise shell.** The shell runs as the daemon's user with that
   account's login shell. If the account's shell refuses logins, the daemon
   refuses to start unless the owner explicitly names a shell. The shell receives
   an environment built from an explicit allowlist and never sees Clayton
   credentials or keys.
10. **Owner-only local state.** The daemon's state directory and files are readable
    only by the host user. Local control requests are authenticated.
11. **Host audit trail.** The host records device registration, connection,
    disconnection, and revocation in a local, bounded log.

## Out of scope

- Protecting the host from its own user.
- Protecting a session from a device that is compromised while its access is valid.
- Hiding traffic volume and timing from the relay or the network.
