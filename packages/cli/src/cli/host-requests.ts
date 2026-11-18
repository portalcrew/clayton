import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type AccessTerm, ClaytonError, DEFAULT_ACCESS_TERM } from "@clayton/client";
import QRCode from "qrcode";
import { acquireHostLock } from "../daemon/control-endpoint.ts";
import type { ControlResponse } from "../daemon/control-protocol.ts";
import { ensureHost, requestHost } from "../daemon/host-client.ts";
import { defaultShell } from "../host/default-shell.ts";
import { revokeAccessAcross, revokeAllAccess } from "../state/computer-identity.ts";
import { createIdentityStore } from "../state/identity-store.ts";
import { parseOrigin } from "./arguments.ts";

/** What a host a command starts runs: the same `clayton`, of this version, in the command's environment. */
export interface HostStart {
    readonly entry: string;
    readonly version: string;
    readonly env: NodeJS.ProcessEnv;
}

/**
 * Revokes all access through the running host, which serializes it with its own credential rotation, or directly
 * while holding the host lock, so no host can start and rotate meanwhile.
 */
export async function revokeEverywhere(directory: string, signal: AbortSignal): Promise<number> {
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
                return await revokeAccessAcross(
                    () => revokeAllAccess(createIdentityStore(directory), signal),
                    () => revokeAllAccess(createIdentityStore(join(directory, "management")), signal),
                );
            } finally {
                release();
            }
        }
        // A host started between the two checks; ask it.
    }
}

/** Starts the host when needed and asks it to share: the given command when nothing is shared yet. */
export async function shareThroughHost(
    directory: string,
    request: {
        readonly relay: string | undefined;
        readonly term: AccessTerm | undefined;
        readonly commandLine: readonly string[];
        readonly cwd: string;
    },
    start: HostStart,
    signal: AbortSignal,
): Promise<Extract<ControlResponse, { kind: "managing" }>> {
    const relayOrigin = parseOrigin(request.relay);
    const [command = defaultShell(process.env, process.platform), ...args] = request.commandLine;
    await ensureHost(directory, start, signal);
    return expectShared(
        await requestHost(
            directory,
            {
                kind: "manage",
                relayOrigin,
                term: request.term ?? DEFAULT_ACCESS_TERM,
                initial: { command, args },
                cwd: request.cwd,
                env: definedEnvironment(start.env),
            },
            signal,
        ),
    );
}

/**
 * Saves the link's QR code as a PNG only this account can read, replacing the previous one, and returns its path, or
 * null when it could not be written. The image holds the whole link, encryption secret included.
 */
export async function writeQrCode(directory: string, link: string): Promise<string | null> {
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

function expectShared(response: ControlResponse | null): Extract<ControlResponse, { kind: "managing" }> {
    if (response === null) {
        throw new ClaytonError("host_not_running", "The Clayton host stopped. See clayton logs.");
    }
    switch (response.kind) {
        case "managing":
            return response;
        case "error":
            throw new ClaytonError(response.code, response.message);
        default:
            throw new ClaytonError("invalid_host_response", "The Clayton host sent an unexpected response.");
    }
}

export function definedEnvironment(environment: NodeJS.ProcessEnv): Record<string, string> {
    return Object.fromEntries(
        Object.entries(environment).filter((entry): entry is [string, string] => entry[1] !== undefined),
    );
}
