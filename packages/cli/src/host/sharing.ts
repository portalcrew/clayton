import { type HostMessage, importTerminalKey } from "@clayton/client";
import type { ComputerIdentity } from "../state/identity-store.ts";
import { connectRelay, type RelayStatus, type SharingEnd } from "./relay-connection.ts";
import type { TerminalSession } from "./terminal-session.ts";
import { createViewerChannels, type ViewerChannels } from "./viewer-channels.ts";

/** Whether the terminal is reachable through the relay right now, or why it no longer is. */
export type SharingStatus =
    | { readonly kind: "connecting" }
    | RelayStatus
    | { readonly kind: "ended"; readonly end: Exclude<SharingEnd, { readonly kind: "stopped" }> };

/** One terminal's connection to one relay, and the encrypted channels of the viewers that reach it there. */
export interface Sharing {
    readonly identity: ComputerIdentity;
    readonly status: () => SharingStatus;
    /** Delivers a host message to a viewer channel of this sharing; returns false for a channel it does not own. */
    readonly send: (channel: string, message: HostMessage) => boolean;
    readonly viewers: () => number;
    /** Presents this credential from the next connection on, after the host rotated it. */
    readonly presentCredential: (computerCredential: string) => void;
    /** Sends what is still queued for viewers, such as the exit notice, then closes the connection. */
    readonly stop: () => Promise<void>;
}

export async function startSharing(options: {
    readonly identity: ComputerIdentity;
    readonly session: TerminalSession;
    readonly cwd: string;
    readonly onStatus: (status: SharingStatus) => void;
}): Promise<Sharing> {
    const { identity, session } = options;
    const key = await importTerminalKey(identity.encryptionSecret, identity.computerId);
    let status: SharingStatus = { kind: "connecting" };
    let credential = identity.computerCredential;
    const report = (next: SharingStatus) => {
        status = next;
        options.onStatus(next);
    };
    const lifetime = new AbortController();
    let channels: ViewerChannels | null = null;
    const connection = connectRelay({
        relayOrigin: identity.relayOrigin,
        computerId: identity.computerId,
        computerCredential: () => credential,
        onFrame: (frame) => {
            switch (frame.type) {
                case "frame":
                    channels?.receive(frame.channel, frame);
                    return;
                case "viewer.left":
                    channels?.left(frame.channel);
                    return;
                default:
                    return frame satisfies never;
            }
        },
        onStatus: report,
        onDisconnected: () => channels?.reset(),
        signal: lifetime.signal,
    });
    channels = createViewerChannels(key, session, (frame) => connection.send(frame), options.cwd);
    void connection.ended.then((end) => {
        channels?.reset();
        if (end.kind !== "stopped") {
            report({ kind: "ended", end });
        }
    });
    return {
        identity,
        status: () => status,
        send: (channel, message) => {
            if (channels?.owns(channel) !== true) {
                return false;
            }
            channels.send(channel, message);
            return true;
        },
        viewers: () => channels?.count() ?? 0,
        presentCredential: (computerCredential) => {
            credential = computerCredential;
        },
        stop: async () => {
            channels?.cancelFiles();
            await channels?.drain();
            lifetime.abort();
            await connection.ended;
            await channels?.drain();
        },
    };
}
