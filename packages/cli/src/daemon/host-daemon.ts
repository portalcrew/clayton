import { timingSafeEqual } from "node:crypto";
import { appendFileSync, renameSync, statSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { ClaytonApiError, ClaytonError, sharingLink } from "@clayton/client";
import * as v from "valibot";
import {
    ensureIdentity,
    isCredentialReused,
    revokeAccessAcross,
    revokeAllAccess,
    rotateCredential,
} from "../state/computer-identity.ts";
import { createIdentityStore } from "../state/identity-store.ts";
import {
    acquireHostLock,
    type ControlEndpoint,
    controlEndpoint,
    prepareEndpoint,
    secureEndpoint,
} from "./control-endpoint.ts";
import {
    type ControlRequest,
    type ControlResponse,
    controlRequestSchema,
    readJsonLines,
    writeJsonLine,
} from "./control-protocol.ts";
import { type HostedTerminal, startHostedTerminal } from "./hosted-terminal.ts";

import { createTerminalManager } from "./terminal-manager.ts";

const MAX_LOG_BYTES = 1024 * 1024;
/** How often a host that keeps sharing replaces the computer's credential. */
const ROTATION_INTERVAL_MILLISECONDS = 24 * 60 * 60 * 1000;
const REUSE_NOTICE =
    "Clayton found this computer's credential used elsewhere, so every device and sharing link lost access and this computer was registered again.";

export function hostLogPath(stateDirectory: string): string {
    return join(stateDirectory, "host.log");
}

/**
 * The background host: it keeps this computer's shared terminal running whether or not a `clayton` command or a
 * local window is open, and answers the commands that reach it over the control endpoint. Only one runs per
 * installation; a second one exits at once.
 */
export async function runHostDaemon(options: { readonly stateDirectory: string; readonly version: string }) {
    const { stateDirectory } = options;
    const release = acquireHostLock(stateDirectory);
    if (release === null) {
        return;
    }
    const log = openLog(hostLogPath(stateDirectory));
    const endpoint = await controlEndpoint(stateDirectory);
    const identities = createIdentityStore(stateDirectory);
    const lifetime = new AbortController();
    // The terminal this host shares; its program ending clears it.
    const hosted: { terminal: HostedTerminal | null } = { terminal: null };
    // Credential work runs one operation at a time: sharing, rotation and revocation must never present a credential
    // another one just replaced, and two share requests at once start one terminal, not two.
    let queue: Promise<unknown> = Promise.resolve();
    const serially = <T>(work: () => Promise<T>): Promise<T> => {
        const result = queue.then(work);
        queue = result.catch(() => undefined);
        return result;
    };

    const manager = createTerminalManager({
        identities: createIdentityStore(join(stateDirectory, "management")),
        signal: lifetime.signal,
        log,
        serially,
    });

    const shareOnce = async (
        request: Extract<ControlRequest, { kind: "share" }>,
        notice: string | undefined,
    ): Promise<ControlResponse> => {
        let identity = await ensureIdentity(identities, request.relayOrigin, lifetime.signal);
        if (hosted.terminal !== null && hosted.terminal.relayOrigin !== request.relayOrigin) {
            return {
                kind: "error",
                code: "shared_through_another_relay",
                message: `This computer's terminal is shared through ${hosted.terminal.relayOrigin}. Run clayton stop to end it first.`,
            };
        }
        let started = false;
        if (hosted.terminal === null) {
            const terminal = startHostedTerminal({ ...request, log });
            hosted.terminal = terminal;
            started = true;
            void terminal.exited.then(() => {
                if (hosted.terminal === terminal) {
                    hosted.terminal = null;
                }
            });
        }
        if (hosted.terminal.needsSharing(identity)) {
            // A fresh credential for every new connection: a copy taken earlier stops working, and using it is noticed.
            identity = await rotateCredential(identities, identity, lifetime.signal);
        }
        const { ticket, encryptionSecret, expiresAt, accessExpiresAt } = await hosted.terminal.share(
            identity,
            request.term,
            lifetime.signal,
        );
        log(started ? "Created a sharing link for the new terminal." : "Created a sharing link for the terminal.");
        return {
            kind: "shared",
            link: sharingLink(identity.relayOrigin, identity.computerId, { ticket, encryptionSecret }),
            expiresAt,
            accessExpiresAt,
            started,
            terminal: hosted.terminal.status(),
            ...(notice === undefined ? {} : { notice }),
        };
    };

    const share = async (request: Extract<ControlRequest, { kind: "share" }>): Promise<ControlResponse> => {
        try {
            return await shareOnce(request, undefined);
        } catch (error) {
            if (!isCredentialReused(error)) {
                throw error;
            }
            // The relay locked the Computer and ended every access; only a new Computer can be shared now.
            await identities.remove(request.relayOrigin);
            log(REUSE_NOTICE);
            return await shareOnce(request, REUSE_NOTICE);
        }
    };

    /** Rotates the credential of the Computer the terminal is shared as, keeping the connection open. */
    const rotateShared = async () => {
        const terminal = hosted.terminal;
        if (terminal === null || terminal.status().sharing.kind === "ended") {
            return;
        }
        const identity = await identities.read(terminal.relayOrigin);
        if (identity === null) {
            return;
        }
        try {
            const rotated = await rotateCredential(identities, identity, lifetime.signal);
            terminal.presentCredential(rotated.computerCredential);
            log("Rotated this computer's credential.");
        } catch (error) {
            if (!isCredentialReused(error)) {
                throw error;
            }
            await identities.remove(terminal.relayOrigin);
            log(`${REUSE_NOTICE} Run clayton share to share again.`);
        }
    };
    const rotation = setInterval(() => {
        void serially(async () => {
            await rotateShared();
            await manager.rotate();
        }).catch((error: unknown) =>
            log(`Could not rotate this computer's credential; trying again later: ${String(error)}`),
        );
    }, ROTATION_INTERVAL_MILLISECONDS);
    rotation.unref();

    const respond = async (socket: Socket, line: unknown): Promise<((line: unknown) => void) | null> => {
        if (!authorized(line, endpoint)) {
            writeJsonLine(socket, { kind: "error", code: "unauthorized", message: "Invalid control token" });
            socket.end();
            return null;
        }
        const parsed = v.safeParse(controlRequestSchema, line);
        if (!parsed.success) {
            writeJsonLine(socket, { kind: "error", code: "invalid_request", message: "Invalid control request" });
            socket.end();
            return null;
        }
        const request = parsed.output;
        const reply = (response: ControlResponse) => {
            writeJsonLine(socket, response);
            socket.end();
        };
        switch (request.kind) {
            case "status":
                reply({
                    kind: "status",
                    pid: process.pid,
                    version: options.version,
                    terminal: hosted.terminal?.status() ?? manager.primary()?.status() ?? null,
                    ...(manager.active() ? { managing: true } : {}),
                });
                return null;
            case "manage":
                reply(
                    await serially(
                        async (): Promise<ControlResponse> => ({
                            kind: "managing",
                            ...(await manager.share(request)),
                        }),
                    ).catch(errorResponse),
                );
                return null;
            case "share":
                reply(await serially(() => share(request)).catch(errorResponse));
                return null;
            case "revoke":
                reply(
                    await serially(async (): Promise<ControlResponse> => {
                        const relays = await revokeAccessAcross(
                            () => revokeAllAccess(identities, lifetime.signal),
                            manager.revoke,
                        );
                        log("Revoked every device and sharing link of this computer.");
                        return { kind: "revoked", relays };
                    }).catch(errorResponse),
                );
                return null;
            case "stop":
                reply({ kind: "stopping" });
                lifetime.abort();
                return null;
            case "attach": {
                const terminal = hosted.terminal ?? manager.primary();
                if (terminal === null) {
                    reply({ kind: "error", code: "not_shared", message: "No terminal is shared on this computer." });
                    return null;
                }
                return terminal.attach(socket, request.size);
            }
            default:
                return request satisfies never;
        }
    };

    const sockets = new Set<Socket>();
    const server = createServer((socket) => {
        sockets.add(socket);
        socket.once("close", () => sockets.delete(socket));
        socket.on("error", () => socket.destroy());
        let next: ((line: unknown) => void) | null | undefined;
        readJsonLines(socket, (line) => {
            if (next === undefined) {
                next = null;
                void respond(socket, line).then((handler) => {
                    next = handler;
                });
            } else {
                next?.(line);
            }
        });
    });

    const stop = () => lifetime.abort();
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    process.on("uncaughtException", (error) => {
        log(`Stopped after an unexpected error: ${error.stack ?? error.message}`);
        process.exit(1);
    });
    try {
        await prepareEndpoint(endpoint);
        await new Promise<void>((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
            const mask = process.umask(0o077);
            try {
                server.listen(endpoint.path);
            } finally {
                process.umask(mask);
            }
        });
        await secureEndpoint(endpoint);
        log(`Host ${options.version} started (process ${process.pid}).`);
        await new Promise<void>((resolve) =>
            lifetime.signal.addEventListener("abort", () => resolve(), { once: true }),
        );
        log("Stopping.");
        await queue;
        await manager.stop();
        const current = hosted.terminal;
        if (current !== null) {
            current.terminate();
            await current.exited;
        }
    } finally {
        for (const socket of sockets) {
            socket.destroy();
        }
        await new Promise<void>((resolve) => server.close(() => resolve()));
        clearInterval(rotation);
        release();
        log("Host stopped.");
    }
}

function authorized(line: unknown, endpoint: ControlEndpoint): boolean {
    const token = typeof line === "object" && line !== null ? Reflect.get(line, "token") : undefined;
    if (typeof token !== "string") {
        return false;
    }
    const given = Buffer.from(token);
    const expected = Buffer.from(endpoint.token);
    return given.length === expected.length && timingSafeEqual(given, expected);
}

function errorResponse(error: unknown): ControlResponse {
    if (error instanceof ClaytonApiError && (error.code === "unauthorized" || error.code === "not_found")) {
        return {
            kind: "error",
            code: "unauthorized",
            message:
                "Clayton no longer accepts this computer's credential. Run clayton revoke-all-access, then share again.",
        };
    }
    if (error instanceof ClaytonError) {
        return { kind: "error", code: error.code, message: error.message };
    }
    return { kind: "error", code: "host_failed", message: error instanceof Error ? error.message : String(error) };
}

/** Appends timestamped lines to the host log, keeping the previous log once it passes a megabyte. */
function openLog(path: string): (line: string) => void {
    try {
        if (statSync(path).size > MAX_LOG_BYTES) {
            renameSync(path, `${path}.1`);
        }
    } catch {
        // No log yet.
    }
    return (line) => {
        try {
            appendFileSync(path, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 });
        } catch {
            // A full disk must not stop the terminal.
        }
    };
}
