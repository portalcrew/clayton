import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { type AccessTerm, accessTermSchema, ClaytonApiError, ClaytonError, DEFAULT_ACCESS_TERM } from "@clayton/client";
import { Command, InvalidArgumentError } from "commander";
import QRCode from "qrcode";
import * as v from "valibot";
import packageMetadata from "../../package.json" with { type: "json" };
import { acquireHostLock } from "../daemon/control-endpoint.ts";
import type { ControlResponse, TerminalStatus } from "../daemon/control-protocol.ts";
import { attachHost, type Detachment, ensureHost, requestHost, stopHost } from "../daemon/host-client.ts";
import { hostLogPath, runHostDaemon } from "../daemon/host-daemon.ts";
import { defaultShell } from "../host/default-shell.ts";
import { revokeAllAccess } from "../state/computer-identity.ts";
import { createIdentityStore } from "../state/identity-store.ts";
import { resolveStateDirectory } from "../state/state-directory.ts";

// Node 22 calls its built-in SQLite module experimental and says so on stderr when it loads. Clayton uses it only for
// the host lock, so that notice is noise in a person's terminal and in an agent's JSON; every other warning still shows.
const printWarnings = process.listeners("warning");
process.removeAllListeners("warning");
process.on("warning", (warning) => {
    if (!(warning.name === "ExperimentalWarning" && /SQLite/u.test(warning.message))) {
        for (const print of printWarnings) {
            print(warning);
        }
    }
});

const VERSION = packageMetadata.version;
const stateDirectory = () => resolveStateDirectory(process.env, homedir(), process.platform);
/** What a host this command starts runs: this same `clayton`, in this command's environment. */
const hostStart = () => ({ entry: process.argv[1] ?? "", version: VERSION, env: process.env });

const program = new Command()
    .name("clayton")
    .description("Share a terminal, such as a Claude Code session, with your browser or an AI agent.")
    .version(VERSION, "-v, --version")
    .showHelpAfterError();

program
    .command("share")
    .description("Share this computer's terminal and print a one-time link; starts the command if none is shared")
    .argument("[command...]", "command to run, after --; your shell by default", [])
    .option("--relay <origin>", "Clayton origin, for example https://clayton.example.com", process.env["CLAYTON_RELAY"])
    .option("--term <term>", "how long a device that opens the link keeps access: 1h, 1d, 7d or 30d", parseTerm)
    .option("--no-wait", "open the terminal here at once instead of waiting for Enter")
    .action(async (commandLine: string[], flags: { relay?: string; term?: AccessTerm; wait: boolean }) => {
        const interactive = process.stdin.isTTY && process.stdout.isTTY;
        const signal = shutdownSignal();
        const directory = stateDirectory();
        const shared = await shareThroughHost(
            directory,
            { relay: flags.relay, term: flags.term, commandLine, cwd: process.cwd() },
            signal,
        );
        const minutes = Math.round((shared.expiresAt - Date.now()) / 60_000);
        const qr = interactive ? await QRCode.toString(shared.link, { type: "utf8", errorCorrectionLevel: "L" }) : "";
        if (shared.notice !== undefined) {
            process.stdout.write(`${shared.notice}\n`);
        }
        const running = shared.started
            ? ""
            : `Sharing the terminal already running ${describeCommand(shared.terminal)}.\n`;
        process.stdout.write(
            `${qr}\n${running}Open this link on one device within ${minutes} minutes. It works once.\n${shared.link}\n\n` +
                "Anyone with this link can type into this terminal. Treat it like a password.\n",
        );
        if (!interactive) {
            process.stdout.write("The terminal keeps running in the background; clayton stop ends it.\n");
            return;
        }
        if (flags.wait) {
            const prompt = createInterface({ input: process.stdin, output: process.stdout });
            await prompt.question("Press Enter to open it here. Ctrl-] later leaves it running in the background. ", {
                signal,
            });
            prompt.close();
        }
        process.exitCode = report(
            await attachHost(directory, { input: process.stdin, output: process.stdout }, signal),
        );
    });

program
    .command("setup")
    .description("For AI agents: share this computer's terminal and print the link and its QR code as one JSON line")
    .argument("[command...]", "command to run, after --; your shell by default", [])
    .option("--relay <origin>", "Clayton origin, for example https://clayton.example.com", process.env["CLAYTON_RELAY"])
    .option("--cwd <directory>", "absolute directory to start the command in; the current directory by default")
    .option("--term <term>", "how long a device that opens the link keeps access: 1h, 1d, 7d or 30d", parseTerm)
    .action(async (commandLine: string[], flags: { relay?: string; cwd?: string; term?: AccessTerm }) => {
        const directory = stateDirectory();
        try {
            const cwd = await parseDirectory(flags.cwd ?? process.cwd());
            const shared = await shareThroughHost(
                directory,
                { relay: flags.relay, term: flags.term, commandLine, cwd },
                shutdownSignal(),
            );
            const qrPath = await writeQrCode(directory, shared.link);
            process.stdout.write(
                `${JSON.stringify({
                    status: "ready",
                    url: shared.link,
                    expiresAt: new Date(shared.expiresAt).toISOString(),
                    accessExpiresAt:
                        shared.accessExpiresAt === null ? null : new Date(shared.accessExpiresAt).toISOString(),
                    qrPath,
                    terminal: {
                        command: describeCommand(shared.terminal),
                        cwd: shared.terminal.cwd,
                        started: shared.started,
                    },
                    ...(shared.notice === undefined ? {} : { notice: shared.notice }),
                })}\n`,
            );
        } catch (error) {
            const code = error instanceof ClaytonError ? error.code : "setup_failed";
            const message = error instanceof Error ? error.message : String(error);
            process.stdout.write(`${JSON.stringify({ status: "error", error: { code, message } })}\n`);
            process.exitCode = 1;
        }
    });

program
    .command("attach")
    .description("Open this computer's shared terminal in this window; Ctrl-] leaves it running")
    .action(async () => {
        if (!process.stdin.isTTY || !process.stdout.isTTY) {
            throw new ClaytonError("not_interactive", "clayton attach needs an interactive terminal.");
        }
        process.exitCode = report(
            await attachHost(stateDirectory(), { input: process.stdin, output: process.stdout }, shutdownSignal()),
        );
    });

program
    .command("status")
    .description("Show whether the background host runs and what it shares")
    .option("--json", "print the status as JSON")
    .action(async (flags: { json?: boolean }) => {
        const status = await requestHost(stateDirectory(), { kind: "status" }, shutdownSignal());
        if (flags.json === true) {
            process.stdout.write(`${JSON.stringify(status?.kind === "status" ? status : { kind: "stopped" })}\n`);
            return;
        }
        if (status?.kind !== "status") {
            process.stdout.write("The Clayton host is not running.\n");
            return;
        }
        process.stdout.write(`The Clayton host ${status.version} is running (process ${status.pid}).\n`);
        process.stdout.write(status.terminal === null ? "No terminal is shared.\n" : describeTerminal(status.terminal));
    });

program
    .command("start")
    .description("Start the background host if it is not running")
    .action(async () => {
        const status = await ensureHost(stateDirectory(), hostStart(), shutdownSignal());
        process.stdout.write(`The Clayton host ${status.version} is running (process ${status.pid}).\n`);
    });

program
    .command("stop")
    .description("Stop the background host, ending the shared program")
    .action(async () => {
        const stopped = await stopHost(stateDirectory(), shutdownSignal());
        process.stdout.write(stopped ? "The Clayton host stopped.\n" : "The Clayton host was not running.\n");
    });

program
    .command("restart")
    .description("Restart the background host with this version of clayton, ending the shared program")
    .action(async () => {
        const signal = shutdownSignal();
        await stopHost(stateDirectory(), signal);
        const status = await ensureHost(stateDirectory(), hostStart(), signal);
        process.stdout.write(`The Clayton host ${status.version} is running (process ${status.pid}).\n`);
    });

program
    .command("logs")
    .description("Print the background host's log")
    .action(async () => {
        try {
            process.stdout.write(await readFile(hostLogPath(stateDirectory()), "utf8"));
        } catch (cause) {
            if (!(cause instanceof Error && "code" in cause && cause.code === "ENOENT")) {
                throw cause;
            }
            process.stdout.write("The Clayton host has not written a log yet.\n");
        }
    });

program
    .command("revoke-all-access")
    .description("End every device and sharing link of this computer and replace its credentials")
    .action(async () => {
        const revoked = await revokeEverywhere(stateDirectory(), shutdownSignal());
        process.stdout.write(
            revoked > 0
                ? "Every device and sharing link of this computer has lost access.\n"
                : "This computer has not shared a terminal yet.\n",
        );
    });

program.command("__host", { hidden: true }).action(async () => {
    await runHostDaemon({ stateDirectory: stateDirectory(), version: VERSION });
});

/**
 * Revokes all access through the running host, which serializes it with its own credential rotation, or directly
 * while holding the host lock, so no host can start and rotate meanwhile.
 */
async function revokeEverywhere(directory: string, signal: AbortSignal): Promise<number> {
    for (;;) {
        const answer = await requestHost(directory, { kind: "revoke" }, signal);
        if (answer !== null) {
            if (answer.kind === "revoked") {
                return answer.relays;
            }
            throw answer.kind === "error"
                ? new ClaytonError(answer.code, answer.message)
                : new ClaytonError("invalid_host_response", "The Clayton host sent an unexpected response.");
        }
        const release = acquireHostLock(directory);
        if (release !== null) {
            try {
                return await revokeAllAccess(createIdentityStore(directory), signal);
            } finally {
                release();
            }
        }
        // A host started between the two checks; ask it.
    }
}

/** The exit code a command that showed the terminal ends with: the program's, once it exited. */
function report(detachment: Detachment): number {
    switch (detachment.kind) {
        case "detached":
            process.stdout.write(
                "[clayton] The terminal keeps running in the background; clayton attach opens it again.\n",
            );
            return 0;
        case "exited":
            return detachment.exitCode;
        case "lost":
            process.stdout.write("[clayton] Lost the connection to the Clayton host. See clayton logs.\n");
            return 1;
        default:
            return detachment satisfies never;
    }
}

/** Starts the host when needed and asks it to share: the given command when nothing is shared yet. */
async function shareThroughHost(
    directory: string,
    request: {
        readonly relay: string | undefined;
        readonly term: AccessTerm | undefined;
        readonly commandLine: readonly string[];
        readonly cwd: string;
    },
    signal: AbortSignal,
): Promise<Extract<ControlResponse, { kind: "shared" }>> {
    const relayOrigin = parseOrigin(request.relay);
    const [command = defaultShell(process.env, process.platform), ...args] = request.commandLine;
    await ensureHost(directory, hostStart(), signal);
    return expectShared(
        await requestHost(
            directory,
            {
                kind: "share",
                relayOrigin,
                term: request.term ?? DEFAULT_ACCESS_TERM,
                command,
                args,
                cwd: request.cwd,
                env: definedEnvironment(process.env),
            },
            signal,
        ),
    );
}

/**
 * Saves the link's QR code as a PNG only this account can read, replacing the previous one, and returns its path, or
 * null when it could not be written. The image holds the whole link, encryption secret included.
 */
async function writeQrCode(directory: string, link: string): Promise<string | null> {
    const path = join(directory, "sharing-link.png");
    try {
        const image = await QRCode.toBuffer(link, { type: "png", errorCorrectionLevel: "L", margin: 2, scale: 6 });
        await rm(path, { force: true });
        await writeFile(path, image, { mode: 0o600, flag: "wx" });
        return path;
    } catch {
        return null;
    }
}

async function parseDirectory(value: string): Promise<string> {
    if (!isAbsolute(value)) {
        throw new ClaytonError("invalid_cwd", `--cwd must be an absolute path, not ${value}`);
    }
    const metadata = await stat(value).catch(() => null);
    if (metadata?.isDirectory() !== true) {
        throw new ClaytonError("invalid_cwd", `${value} is not a directory`);
    }
    return value;
}

function expectShared(response: ControlResponse | null): Extract<ControlResponse, { kind: "shared" }> {
    if (response === null) {
        throw new ClaytonError("host_not_running", "The Clayton host stopped. See clayton logs.");
    }
    switch (response.kind) {
        case "shared":
            return response;
        case "error":
            throw new ClaytonError(response.code, response.message);
        default:
            throw new ClaytonError("invalid_host_response", "The Clayton host sent an unexpected response.");
    }
}

function describeCommand(terminal: TerminalStatus): string {
    return [terminal.command, ...terminal.args].join(" ");
}

function describeTerminal(terminal: TerminalStatus): string {
    const sharing = (() => {
        switch (terminal.sharing.kind) {
            case "connecting":
                return "connecting to Clayton";
            case "connected":
                return "shared";
            case "reconnecting":
                return "reconnecting to Clayton";
            case "ended":
                return `no longer shared (${terminal.sharing.reason})`;
            default:
                return terminal.sharing satisfies never;
        }
    })();
    return (
        `Running ${describeCommand(terminal)} in ${terminal.cwd} since ${new Date(terminal.startedAt).toLocaleString()}.\n` +
        `Through ${terminal.relayOrigin}: ${sharing}; ${terminal.viewers} device(s) open, ${terminal.attached} local window(s).\n`
    );
}

function definedEnvironment(environment: NodeJS.ProcessEnv): Record<string, string> {
    return Object.fromEntries(
        Object.entries(environment).filter((entry): entry is [string, string] => entry[1] !== undefined),
    );
}

function parseTerm(value: string): AccessTerm {
    const parsed = v.safeParse(accessTermSchema, value);
    if (!parsed.success) {
        throw new InvalidArgumentError("Use 1h, 1d, 7d or 30d.");
    }
    return parsed.output;
}

function parseOrigin(value: string | undefined): string {
    if (value === undefined) {
        throw new ClaytonError("relay_required", "Pass --relay <origin> or set CLAYTON_RELAY.");
    }
    try {
        const url = new URL(value);
        if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url.hostname))) {
            throw new ClaytonError("insecure_relay", "The relay must use https:// (http:// only on this machine).");
        }
        return url.origin;
    } catch (cause) {
        if (cause instanceof ClaytonError) {
            throw cause;
        }
        throw new ClaytonError("invalid_relay", `${value} is not a valid URL`, { cause });
    }
}

/** The relay no longer recognizes this Computer's credential, for example after a revocation elsewhere. */
function isUnauthorized(error: unknown): boolean {
    return error instanceof ClaytonApiError && (error.code === "unauthorized" || error.code === "not_found");
}

function isLoopback(hostname: string): boolean {
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function shutdownSignal(): AbortSignal {
    const controller = new AbortController();
    for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
        process.once(name, () => controller.abort());
    }
    return controller.signal;
}

try {
    await program.parseAsync(process.argv);
} catch (error) {
    if (isUnauthorized(error)) {
        process.stderr.write("Clayton no longer accepts this computer's credential.\n");
    } else if (error instanceof ClaytonError) {
        process.stderr.write(`${error.message}\n`);
    } else {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    }
    process.exitCode = 1;
}
