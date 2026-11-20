import { ClaytonError, type FileClient } from "@clayton/client";
import { createStore } from "zustand/vanilla";
import {
    applyWindowsUia,
    readWindowsUia,
    type WindowsUiaAction,
    type WindowsUiaSnapshot,
} from "../../services/windows-uia.ts";

type Playback =
    | { readonly kind: "loading" }
    | { readonly kind: "playing" }
    | { readonly kind: "failed"; readonly message: string };
type Interaction =
    | { readonly kind: "idle" }
    | { readonly kind: "loading" }
    | { readonly kind: "ready"; readonly snapshot: WindowsUiaSnapshot }
    | { readonly kind: "failed"; readonly message: string };
interface ScreenPreviewState {
    readonly playback: Playback;
    readonly interaction: Interaction;
    readonly attempt: number;
    readonly play: (
        append: (bytes: Uint8Array, restart: boolean) => Promise<void>,
        ready: Promise<void>,
        signal: AbortSignal,
    ) => Promise<void>;
    readonly actionError: string | null;
    readonly submit: (action: WindowsUiaAction) => Promise<boolean>;
    readonly startInteraction: () => void;
    readonly endInteraction: () => void;
    readonly fail: (cause: unknown) => void;
    readonly retry: () => void;
    readonly close: () => void;
}
export type ScreenPreviewStore = ReturnType<typeof createScreenPreviewStore>;

export function createScreenPreviewStore(display: number, getFiles: () => FileClient | null) {
    return createStore<ScreenPreviewState>((set) => {
        let current: AbortController | null = null;
        interface InteractionSession {
            readonly controller: AbortController;
            queue: Promise<unknown>;
            timer: ReturnType<typeof setTimeout> | null;
        }
        let interaction: InteractionSession | null = null;
        const close = () => {
            current?.abort();
            current = null;
        };
        const endInteraction = () => {
            if (interaction !== null) {
                interaction.controller.abort();
                if (interaction.timer !== null) {
                    clearTimeout(interaction.timer);
                }
                interaction = null;
            }
            set({ interaction: { kind: "idle" }, actionError: null });
        };
        const refresh = async (signal: AbortSignal) => {
            const files = getFiles();
            try {
                if (files === null) {
                    throw new ClaytonError("windows_uia_disconnected", "The computer is reconnecting.");
                }
                const snapshot = await readWindowsUia(files, signal);
                if (!signal.aborted) {
                    set({ interaction: { kind: "ready", snapshot } });
                }
            } catch (cause) {
                if (!signal.aborted) {
                    set({
                        interaction: {
                            kind: "failed",
                            message: cause instanceof ClaytonError ? cause.message : "Could not load screen controls.",
                        },
                    });
                }
            }
        };
        return {
            playback: { kind: "loading" },
            interaction: { kind: "idle" },
            actionError: null,
            attempt: 0,
            startInteraction: () => {
                if (interaction !== null) {
                    return;
                }
                const active: InteractionSession = {
                    controller: new AbortController(),
                    queue: Promise.resolve(),
                    timer: null,
                };
                interaction = active;
                set({ interaction: { kind: "loading" }, actionError: null });
                const { signal } = active.controller;
                const tick = () => {
                    active.queue = active.queue.then(() => (signal.aborted ? undefined : refresh(signal)));
                    void active.queue.then(() => {
                        if (!signal.aborted) {
                            active.timer = setTimeout(tick, 2_000);
                        }
                    });
                };
                tick();
            },
            submit: (action) => {
                const active = interaction;
                if (active === null) {
                    return Promise.resolve(false);
                }
                const { signal } = active.controller;
                const result = active.queue.then(async () => {
                    if (signal.aborted) {
                        return false;
                    }
                    set({ actionError: null });
                    const files = getFiles();
                    try {
                        if (files === null) {
                            throw new ClaytonError("windows_uia_disconnected", "The computer is reconnecting.");
                        }
                        const applied = await applyWindowsUia(files, action, signal);
                        if (applied && !signal.aborted) {
                            const refreshSignal = AbortSignal.any([signal, AbortSignal.timeout(2_000)]);
                            void files.requestScreenRefresh(display, refreshSignal).catch(() => undefined);
                        }
                        return applied;
                    } catch (cause) {
                        if (!signal.aborted) {
                            set({
                                actionError:
                                    cause instanceof ClaytonError ? cause.message : "Could not operate the control.",
                            });
                        }
                        return false;
                    } finally {
                        if (!signal.aborted) {
                            await refresh(signal);
                        }
                    }
                });
                active.queue = result;
                return result;
            },
            endInteraction,
            close: () => {
                close();
                endInteraction();
            },
            retry: () => {
                close();
                endInteraction();
                set((state) => ({ attempt: state.attempt + 1, playback: { kind: "loading" } }));
            },
            fail: (cause) => {
                close();
                endInteraction();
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
