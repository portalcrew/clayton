import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { createInterface } from "node:readline/promises";
import { type AccessTerm, ClaytonApiError, ClaytonError, DEFAULT_ACCESS_TERM } from "@clayton/client";
import { Command } from "commander";
import QRCode from "qrcode";
import packageMetadata from "../../package.json" with { type: "json" };
import { attachHost, ensureHost, requestHost, stopHost } from "../daemon/host-client.ts";
import { hostLogPath, runHostDaemon } from "../daemon/host-daemon.ts";
import { resolveStateDirectory } from "../state/state-directory.ts";
import { parseDirectory, parseOrigin, parseTerm } from "./arguments.ts";
import {
    definedEnvironment,
    type HostStart,
    revokeEverywhere,
    shareThroughHost,
    writeQrCode,
} from "./host-requests.ts";
import { describeCommand, describeTerminal, report } from "./presentation.ts";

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
const hostStart = (): HostStart => ({ entry: process.argv[1] ?? "", version: VERSION, env: process.env });

const program = new Command()
    .name("clayton")
    .description("Share this computer with your browser or an AI agent.")
    .version(VERSION, "-v, --version")
    .showHelpAfterError();

program
    .command("share")
    .description("Share this computer and print a one-time link; starts the command if no initial terminal is running")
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
            hostStart(),
            signal,
        );
        if (shared.initial === undefined || shared.expiresAt === undefined) {
            throw new ClaytonError(
                "host_update_required",
                "Restart the Clayton host to start a program when sharing this computer.",
            );
        }
        const minutes = Math.round((shared.expiresAt - Date.now()) / 60_000);
        const qr = interactive ? await QRCode.toString(shared.link, { type: "utf8", errorCorrectionLevel: "L" }) : "";
        const running = shared.initial.started
            ? ""
            : `Sharing the computer with the terminal already running ${describeCommand(shared.initial.status)}.\n`;
        process.stdout.write(
            `${qr}\n${running}Open this link on one device within ${minutes} minutes. It works once.\n${shared.link}\n\n` +
                "Anyone with this link can open terminals on this computer and run commands as you. Treat it like a password.\n",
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
    .description("For AI agents: share this computer and print the link and its QR code as one JSON line")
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
                hostStart(),
                shutdownSignal(),
            );
            if (shared.initial === undefined || shared.expiresAt === undefined) {
                throw new ClaytonError(
                    "host_update_required",
                    "Restart the Clayton host to start a program when sharing this computer.",
                );
            }
            const qrPath = await writeQrCode(directory, shared.link);
            process.stdout.write(
                `${JSON.stringify({
                    status: "ready",
                    url: shared.link,
                    expiresAt: new Date(shared.expiresAt).toISOString(),
                    accessExpiresAt:
                        shared.accessExpiresAt == null ? null : new Date(shared.accessExpiresAt).toISOString(),
                    qrPath,
                    terminal: {
                        command: describeCommand(shared.initial.status),
                        cwd: shared.initial.status.cwd,
                        started: shared.initial.started,
                    },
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
        if (status.managing === true) {
            process.stdout.write("Browser terminal management is enabled.\n");
        }
        process.stdout.write(status.terminal === null ? "No terminal is shared.\n" : describeTerminal(status.terminal));
    });

program
    .command("start")
    .description("Start the background host and, with a relay, open access to its terminal list")
    .option("--relay <origin>", "Clayton origin", process.env["CLAYTON_RELAY"])
    .option("--term <term>", "how long the computer link grants access: 1h, 1d, 7d or 30d", parseTerm)
    .action(async (flags: { relay?: string; term?: AccessTerm }) => {
        const signal = shutdownSignal();
        const directory = stateDirectory();
        const relayOrigin = flags.relay === undefined ? null : parseOrigin(flags.relay);
        const status = await ensureHost(directory, hostStart(), signal);
        if (relayOrigin === null) {
            process.stdout.write(`The Clayton host ${status.version} is running (process ${status.pid}).\n`);
            return;
        }
        const response = await requestHost(
            directory,
            {
                kind: "manage",
                relayOrigin,
                term: flags.term ?? DEFAULT_ACCESS_TERM,
                cwd: process.cwd(),
                env: definedEnvironment(process.env),
            },
            signal,
        );
        if (response?.kind !== "managing") {
            throw response?.kind === "error"
                ? new ClaytonError(response.code, response.message)
                : new ClaytonError(
                      "invalid_host_response",
                      "The Clayton host could not open the terminal list. Check its version and logs.",
                  );
        }
        process.stdout.write(
            `Open this one-time link to manage terminals on this computer. Treat it like a password.\n${response.link}\n`,
        );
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

/** The relay no longer recognizes this Computer's credential, for example after a revocation elsewhere. */
function isUnauthorized(error: unknown): boolean {
    return error instanceof ClaytonApiError && (error.code === "unauthorized" || error.code === "not_found");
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
