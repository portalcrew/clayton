import { homedir } from "node:os";
import { createInterface } from "node:readline/promises";
import { type AccessTerm, accessTermSchema, ClaytonApiError, ClaytonError, DEFAULT_ACCESS_TERM } from "@clayton/client";
import { Command, InvalidArgumentError } from "commander";
import QRCode from "qrcode";
import * as v from "valibot";
import { defaultShell } from "../host/default-shell.ts";
import { type ShareEvent, share } from "../host/share.ts";
import { revokeAllAccess } from "../state/computer-identity.ts";
import { createIdentityStore } from "../state/identity-store.ts";
import { resolveStateDirectory } from "../state/state-directory.ts";

const program = new Command()
    .name("clayton")
    .description("Share a terminal, such as a Claude Code session, with your browser.")
    .showHelpAfterError();

program
    .command("share")
    .description("Run a command in a terminal you can also open from a browser")
    .argument("[command...]", "command to run, after --", [])
    .option("--relay <origin>", "Clayton origin, for example https://clayton.example.com", process.env["CLAYTON_RELAY"])
    .option("--term <term>", "how long a device that opens the link keeps access: 1h, 1d, 7d or 30d", parseTerm)
    .option("--no-wait", "start the command immediately instead of waiting for Enter")
    .action(async (commandLine: string[], flags: { relay?: string; term?: AccessTerm; wait: boolean }) => {
        const relayOrigin = parseOrigin(flags.relay);
        const [command = defaultShell(process.env, process.platform), ...args] = commandLine;
        const interactive = process.stdin.isTTY && process.stdout.isTTY;
        const signal = shutdownSignal();
        const exitCode = await share({
            relayOrigin,
            term: flags.term ?? DEFAULT_ACCESS_TERM,
            command,
            args,
            cwd: process.cwd(),
            env: process.env,
            identities: createIdentityStore(resolveStateDirectory(process.env, homedir(), process.platform)),
            local: interactive ? { input: process.stdin, output: process.stdout } : null,
            presentLink: async (link, expiresAt) => {
                const minutes = Math.round((expiresAt - Date.now()) / 60_000);
                const qr = interactive ? await QRCode.toString(link, { type: "utf8", errorCorrectionLevel: "L" }) : "";
                process.stdout.write(
                    `${qr}\nOpen this link on one device within ${minutes} minutes. It works once.\n${link}\n\n` +
                        "Anyone with this link can type into this terminal. Treat it like a password.\n",
                );
                if (interactive && flags.wait) {
                    const prompt = createInterface({ input: process.stdin, output: process.stdout });
                    await prompt.question(`Press Enter to start ${command}. `, { signal });
                    prompt.close();
                }
            },
            report: (event) => process.stderr.write(describe(event, interactive)),
            signal,
        });
        process.exitCode = exitCode;
    });

program
    .command("revoke-all-access")
    .description("End every device and sharing link of this computer and replace its credentials")
    .action(async () => {
        const revoked = await revokeAllAccess(
            createIdentityStore(resolveStateDirectory(process.env, homedir(), process.platform)),
            shutdownSignal(),
        );
        process.stdout.write(
            revoked > 0
                ? "Every device and sharing link of this computer has lost access.\n"
                : "This computer has not shared a terminal yet.\n",
        );
    });

function describe(event: ShareEvent, interactive: boolean): string {
    // In an interactive terminal the shared program owns the screen; notices start on a fresh line.
    const prefix = interactive ? "\r\n" : "";
    switch (event.kind) {
        case "relay":
            switch (event.status.kind) {
                case "connected":
                    return interactive ? "" : "Sharing: connected to Clayton.\n";
                case "reconnecting":
                    return event.status.attempt === 1 ? `${prefix}[clayton] Connection lost; reconnecting...\r\n` : "";
                default:
                    return event.status satisfies never;
            }
        case "sharing-ended":
            switch (event.end.kind) {
                case "revoked":
                    return `${prefix}[clayton] Access was revoked. This terminal is no longer shared.\r\n`;
                case "replaced":
                    return `${prefix}[clayton] Another clayton share took over. This terminal is no longer shared.\r\n`;
                case "unauthorized":
                    return `${prefix}[clayton] Clayton no longer accepts this computer's credential. This terminal is no longer shared.\r\n`;
                case "stopped":
                    return "";
                default:
                    return event.end satisfies never;
            }
        default:
            return event satisfies never;
    }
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
