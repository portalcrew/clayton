import {
    type AccessTerm,
    ClaytonApiError,
    createClaytonApi,
    type HostMessage,
    importTerminalKey,
    sharingLink,
    type TerminalSize,
} from "@clayton/client";
import { type ComputerIdentity, type IdentityStore, newIdentity } from "../state/identity-store.ts";
import { connectRelay, type RelayStatus, type SharingEnd } from "./relay-connection.ts";
import { type LocalTerminal, startTerminalSession, type TerminalSession } from "./terminal-session.ts";
import { createViewerChannels } from "./viewer-channels.ts";

export interface ShareOptions {
    readonly relayOrigin: string;
    readonly term: AccessTerm;
    readonly command: string;
    readonly args: readonly string[];
    readonly cwd: string;
    readonly env: NodeJS.ProcessEnv;
    readonly identities: IdentityStore;
    readonly local: LocalTerminal | null;
    /** Shows the sharing link; resolves when the person is ready for the terminal to start. */
    readonly presentLink: (link: string, expiresAt: number) => Promise<void>;
    readonly report: (event: ShareEvent) => void;
    readonly signal: AbortSignal;
}

export type ShareEvent =
    | { readonly kind: "relay"; readonly status: RelayStatus }
    | { readonly kind: "sharing-ended"; readonly end: SharingEnd };

const DEFAULT_SIZE: TerminalSize = { cols: 100, rows: 30 };

/**
 * Starts the command in a shared terminal. The terminal keeps running locally if sharing ends early; the returned
 * promise resolves with the command's exit code.
 */
export async function share(options: ShareOptions): Promise<number> {
    const identity = await ensureIdentity(options);
    const api = createClaytonApi(identity.relayOrigin, fetch);
    const link = await api.createSharingLink(
        identity.computerId,
        identity.computerCredential,
        options.term,
        options.signal,
    );
    await options.presentLink(
        sharingLink(identity.relayOrigin, identity.computerId, {
            ticket: link.ticket,
            encryptionSecret: identity.encryptionSecret,
        }),
        link.expiresAt,
    );

    const key = await importTerminalKey(identity.encryptionSecret, identity.computerId);
    let session: TerminalSession | null = null;
    const sharing = new AbortController();
    const stopSharing = () => sharing.abort();
    options.signal.addEventListener("abort", stopSharing, { once: true });
    let connection: ReturnType<typeof connectRelay> | null = null;
    const channels = createViewerChannels(
        key,
        () => session,
        (frame) => connection?.send(frame),
    );
    connection = connectRelay({
        relayOrigin: identity.relayOrigin,
        computerId: identity.computerId,
        computerCredential: identity.computerCredential,
        onFrame: (frame) => {
            switch (frame.type) {
                case "frame":
                    channels.receive(frame.channel, frame);
                    return;
                case "viewer.left":
                    channels.left(frame.channel);
                    return;
                default:
                    return frame satisfies never;
            }
        },
        onStatus: (status) => options.report({ kind: "relay", status }),
        onDisconnected: () => channels.reset(),
        signal: sharing.signal,
    });
    void connection.ended.then((end) => {
        channels.reset();
        if (end.kind !== "stopped") {
            options.report({ kind: "sharing-ended", end });
        }
    });

    session = startTerminalSession({
        command: options.command,
        args: options.args,
        cwd: options.cwd,
        env: options.env,
        size: DEFAULT_SIZE,
        local: options.local,
        send: (channel: string, message: HostMessage) => channels.send(channel, message),
    });
    const abortTerminal = () => session?.terminate();
    options.signal.addEventListener("abort", abortTerminal, { once: true });
    const exitCode = await session.exited;
    // Give viewers a moment to receive the exit notice before the relay connection closes.
    await new Promise((resolve) => setTimeout(resolve, 200));
    sharing.abort();
    await connection.ended;
    options.signal.removeEventListener("abort", stopSharing);
    options.signal.removeEventListener("abort", abortTerminal);
    return exitCode;
}

async function ensureIdentity(options: ShareOptions): Promise<ComputerIdentity> {
    const existing = await options.identities.read();
    if (existing !== null && existing.relayOrigin === options.relayOrigin) {
        return existing;
    }
    const api = createClaytonApi(options.relayOrigin, fetch);
    const created = await api.createComputer(options.signal);
    const identity = newIdentity(options.relayOrigin, created.computerId, created.computerCredential);
    await options.identities.write(identity);
    return identity;
}

/** Replaces the Computer credential and encryption secret, ending every device and sharing link. */
export async function revokeAllAccess(identities: IdentityStore, signal: AbortSignal): Promise<boolean> {
    const identity = await identities.read();
    if (identity === null) {
        return false;
    }
    const api = createClaytonApi(identity.relayOrigin, fetch);
    const { computerCredential } = await api.revokeAllAccess(identity.computerId, identity.computerCredential, signal);
    const replacement = newIdentity(identity.relayOrigin, identity.computerId, computerCredential);
    await identities.write(replacement);
    return true;
}

export function isUnauthorized(error: unknown): boolean {
    return error instanceof ClaytonApiError && (error.code === "unauthorized" || error.code === "not_found");
}
