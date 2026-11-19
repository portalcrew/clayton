import { ClaytonError, type FileClient } from "@clayton/client";
import { createStore } from "zustand/vanilla";

type Playback =
    | { readonly kind: "loading" }
    | { readonly kind: "playing" }
    | { readonly kind: "failed"; readonly message: string };
interface ScreenPreviewState {
    readonly playback: Playback;
    readonly attempt: number;
    readonly play: (
        append: (bytes: Uint8Array) => Promise<void>,
        ready: Promise<void>,
        signal: AbortSignal,
    ) => Promise<void>;
    readonly fail: (cause: unknown) => void;
    readonly retry: () => void;
    readonly close: () => void;
}
export type ScreenPreviewStore = ReturnType<typeof createScreenPreviewStore>;

export function createScreenPreviewStore(display: number, getFiles: () => FileClient | null) {
    return createStore<ScreenPreviewState>((set) => {
        let current: AbortController | null = null;
        const close = () => {
            current?.abort();
            current = null;
        };
        return {
            playback: { kind: "loading" },
            attempt: 0,
            close,
            retry: () => {
                close();
                set((state) => ({ attempt: state.attempt + 1, playback: { kind: "loading" } }));
            },
            fail: (cause) => {
                close();
                set({
                    playback: {
                        kind: "failed",
                        message:
                            cause instanceof ClaytonError && cause.code === "screen_unsupported"
                                ? cause.message
                                : "The screen preview stopped.",
                    },
                });
            },
            play: async (append, ready, life) => {
                const files = getFiles();
                if (files === null) {
                    throw new ClaytonError("screen_disconnected", "The computer is reconnecting.");
                }
                close();
                const stream = new AbortController();
                current = stream;
                const signal = AbortSignal.any([life, stream.signal]);
                const showFirstFrame = ready.then(() => {
                    if (!signal.aborted) {
                        set({ playback: { kind: "playing" } });
                    }
                });
                try {
                    // Observe readiness without blocking the ongoing transfer.
                    await Promise.all([showFirstFrame, files.streamScreen(display, append, signal)]);
                } finally {
                    stream.abort();
                    if (current === stream) {
                        current = null;
                    }
                }
            },
        };
    });
}
