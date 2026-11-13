# Clayton

Open the terminal of your Linux machine from any browser.

Run one setup command on the host, open the link it prints, and you are in your
shell — with full-screen programs like `vim`, `htop`, and `tmux` working as they do
locally. Share access with another of your devices for a limited time, and revoke
it whenever you want.

Clayton relays traffic through Cloudflare, but the terminal is end-to-end
encrypted between your host and each of your devices: the relay never sees what
you type or what the shell prints. See the [security model](docs/SECURITY_MODEL.md).

Clayton is under active development. See [CONTRIBUTING.md](docs/CONTRIBUTING.md) to
build it locally. `experiments/` holds an archived prototype that must not be
deployed.

## License

[MIT](LICENSE)
