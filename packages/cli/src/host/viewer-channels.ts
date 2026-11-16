import {
    type ChannelCipher,
    createChannelCipher,
    FILE_EXPLORER_FEATURE,
    generateEncryptionSecret,
    type HostMessage,
    type HostToRelayFrame,
    PROGRAM_STATUS_FEATURE,
    type SealedFrame,
    type TerminalKey,
    viewerMessageSchema,
} from "@clayton/client";
import * as v from "valibot";
import { createFileSession } from "./file-session.ts";
import type { TerminalSession, Viewer } from "./terminal-session.ts";

type Channel =
    | { readonly kind: "awaiting-hello"; readonly cipher: ChannelCipher }
    | {
          readonly kind: "challenged";
          readonly cipher: ChannelCipher;
          readonly challenge: string;
          readonly viewer: Viewer;
      }
    | {
          readonly kind: "attached";
          readonly cipher: ChannelCipher;
          readonly files: ReturnType<typeof createFileSession> | null;
      };

export interface ViewerChannels {
    readonly receive: (channel: string, frame: SealedFrame) => void;
    readonly left: (channel: string) => void;
    /** Delivers a host message to one viewer. */
    readonly send: (channel: string, message: HostMessage) => void;
    /** Forgets every channel, for example after the relay connection dropped. */
    readonly reset: () => void;
    readonly cancelFiles: () => void;
    readonly owns: (channel: string) => boolean;
    /** Viewers that completed the handshake. */
    readonly count: () => number;
    /** Resolves once every message sealed so far has been handed to the relay connection. */
    readonly drain: () => Promise<void>;
}

/**
 * The host's side of every viewer's encrypted channel. A channel must open with `hello`, answer a fresh challenge
 * with `ready`, and only then may it send input. Any failure rejects the channel; a channel identifier is never
 * accepted twice by the same process.
 */
export function createViewerChannels(
    key: TerminalKey,
    terminal: TerminalSession,
    sendFrame: (frame: HostToRelayFrame) => void,
    cwd: string,
): ViewerChannels {
    const channels = new Map<string, Channel>();
    const used = new Set<string>();
    const sealing = new Set<Promise<unknown>>();

    const clean = (channel: string) => {
        const state = channels.get(channel);
        if (state?.kind === "attached" && state.files !== null) {
            const closing = state.files.close().catch(() => undefined);
            sealing.add(closing);
            void closing.finally(() => sealing.delete(closing));
        }
    };
    const reject = (channel: string) => {
        clean(channel);
        channels.get(channel)?.cipher.close();
        channels.delete(channel);
        terminal.detachViewer(channel);
        sendFrame({ type: "channel.reject", channel });
    };

    const send = (channel: string, message: HostMessage) => {
        const state = channels.get(channel);
        if (state === undefined) {
            return;
        }
        const sealed = state.cipher.seal(message).then(
            (frame) => {
                if (channels.get(channel) === state) {
                    sendFrame({ type: "frame", channel, ...frame });
                }
            },
            () => reject(channel),
        );
        sealing.add(sealed);
        void sealed.finally(() => sealing.delete(sealed));
    };

    const handle = (channel: string, plaintext: unknown) => {
        const state = channels.get(channel);
        const parsed = v.safeParse(viewerMessageSchema, plaintext);
        if (state === undefined) {
            return;
        }
        if (!parsed.success) {
            reject(channel);
            return;
        }
        const message = parsed.output;
        switch (state.kind) {
            case "awaiting-hello": {
                if (message.kind !== "hello") {
                    reject(channel);
                    return;
                }
                const challenge = generateEncryptionSecret();
                const viewer: Viewer = {
                    participation:
                        message.passive === true ? { kind: "observer" } : { kind: "participant", size: message.size },
                    followsProgramStatus: message.features?.includes(PROGRAM_STATUS_FEATURE) === true,
                    ...(message.features?.includes(FILE_EXPLORER_FEATURE) === true ? { fileExplorerRoot: cwd } : {}),
                };
                channels.set(channel, { kind: "challenged", cipher: state.cipher, challenge, viewer });
                send(channel, { kind: "challenge", challenge });
                return;
            }
            case "challenged": {
                if (message.kind !== "ready" || message.challenge !== state.challenge) {
                    reject(channel);
                    return;
                }
                channels.set(channel, {
                    kind: "attached",
                    cipher: state.cipher,
                    files: state.viewer.fileExplorerRoot === undefined ? null : createFileSession(cwd),
                });
                terminal.attachViewer(channel, state.viewer);
                return;
            }
            case "attached":
                switch (message.kind) {
                    case "files.request": {
                        if (state.files === null) {
                            reject(channel);
                            return;
                        }
                        const operation = state.files
                            .request(message.request)
                            .then((result) => {
                                if (channels.get(channel) === state) {
                                    send(channel, { kind: "files.reply", requestId: message.requestId, result });
                                }
                            })
                            .catch(() => reject(channel));
                        sealing.add(operation);
                        void operation.finally(() => sealing.delete(operation));
                        return;
                    }
                    case "input":
                        terminal.inputFromViewer(channel, message.data);
                        return;
                    case "resize":
                        terminal.resizeFromViewer(channel, message.size);
                        return;
                    case "hello":
                    case "ready":
                        reject(channel);
                        return;
                    default:
                        return message satisfies never;
                }
            default:
                return state satisfies never;
        }
    };

    return {
        receive: (channel, frame) => {
            let state = channels.get(channel);
            if (state === undefined) {
                if (used.has(channel)) {
                    sendFrame({ type: "channel.reject", channel });
                    return;
                }
                used.add(channel);
                state = { kind: "awaiting-hello", cipher: createChannelCipher(key, channel, "host") };
                channels.set(channel, state);
            }
            state.cipher.open(frame).then(
                (plaintext) => handle(channel, plaintext),
                () => reject(channel),
            );
        },
        left: (channel) => {
            clean(channel);
            channels.get(channel)?.cipher.close();
            channels.delete(channel);
            terminal.detachViewer(channel);
        },
        send,
        reset: () => {
            for (const [channel, state] of channels) {
                clean(channel);
                state.cipher.close();
            }
            const ended = new Set(channels.keys());
            channels.clear();
            terminal.detachViewers((channel) => ended.has(channel));
        },
        cancelFiles: () => {
            for (const channel of channels.keys()) {
                clean(channel);
            }
        },
        owns: (channel) => channels.has(channel),
        count: () => [...channels.values()].filter((state) => state.kind === "attached").length,
        drain: async () => {
            await Promise.all(sealing);
        },
    };
}
