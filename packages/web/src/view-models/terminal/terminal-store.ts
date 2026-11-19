import {
    ClaytonApiError,
    ClaytonCancellationError,
    ClaytonError,
    connectViewer,
    importTerminalKey,
    type ProgramStatus,
    parseSharingGrant,
    type TerminalKey,
    type TerminalSize,
    type ViewerClosure,
    type ViewerConnection,
} from "@clayton/client";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { DeviceAccess } from "../../services/device-access-storage.ts";
import type { ClaytonApplication } from "../clayton-application.ts";
import { composeInput, typeLines } from "./composed-input.ts";
import { createDevicesStore, type DevicesStore } from "./devices-store.ts";
import { createFileExplorerStore, type FileExplorerStore } from "./file-explorer-store.ts";

/** Where the page is in reaching the shared terminal. */
export type TerminalPhase =
    | { readonly kind: "opening" }
    | { readonly kind: "no-access" }
    | { readonly kind: "link-invalid" }
    | { readonly kind: "connecting" }
    | { readonly kind: "host-offline" }
    | {
          readonly kind: "live";
          readonly title: string;
          readonly exitCode: number | null;
          /** What the program reports about itself, such as Claude Code waiting for permission. */
          readonly programStatus: ProgramStatus;
      }
    | { readonly kind: "reconnecting"; readonly attempt: number }
    | { readonly kind: "access-ended" }
    | { readonly kind: "failed"; readonly message: string };

/** Where terminal bytes are drawn. The terminal component binds one while it is on screen. */
export interface TerminalSink {
    readonly reset: (size: TerminalSize, data: string) => void;
    readonly write: (data: string) => void;
    readonly resize: (size: TerminalSize) => void;
    /** Whether the program in the terminal has enabled bracketed paste, as the rendered terminal tracks it. */
    readonly acceptsPaste: () => boolean;
}

/** The compose box: whether it is open, and composed text waiting for the person to confirm sending it. */
interface ComposerState {
    readonly open: boolean;
    readonly confirmation:
        | { readonly kind: "none" }
        | { readonly kind: "lines"; readonly lines: readonly string[]; readonly submit: boolean };
}

/** This device's access, as far as the page knows. */
export type DeviceAccessView =
    | { readonly kind: "none" }
    /** `ending` turns true an hour before access ends, so the page can say so in time. */
    | { readonly kind: "held"; readonly until: number; readonly ending: boolean };

/** The dialog over the terminal, with the store that runs it. */
export type TerminalPanel =
    | { readonly kind: "none" }
    | { readonly kind: "files"; readonly store: FileExplorerStore }
    | { readonly kind: "devices"; readonly store: DevicesStore };

interface TerminalState {
    readonly computerId: string;
    readonly phase: TerminalPhase;
    readonly access: DeviceAccessView;
    readonly panel: TerminalPanel;
    readonly openDevices: () => void;
    readonly openFiles: () => void;
    readonly closePanel: () => void;
    readonly composer: ComposerState;
    readonly toggleComposer: () => void;
    /** Sends composed text; returns whether it was sent, so the compose box can clear. */
    readonly sendComposed: (text: string, submit: boolean) => boolean;
    readonly confirmComposed: () => void;
    readonly cancelComposed: () => void;
    readonly open: () => void;
    readonly retry: () => void;
    readonly close: () => void;
    readonly input: (data: string) => void;
    /** The size that would fill this viewer's screen; the host decides the terminal's actual size. */
    readonly viewportSize: (size: TerminalSize) => void;
    readonly bindSink: (sink: TerminalSink) => () => void;
}

export type TerminalStore = StoreApi<TerminalState>;

const RECONNECT_DELAYS_MILLISECONDS = [0, 1_000, 2_000, 5_000, 10_000] as const;
const MAX_RECONNECT_ATTEMPTS = 8;
const DEFAULT_SIZE: TerminalSize = { cols: 80, rows: 24 };
/** Limit the cached replay for a replacement surface, independently of the attached terminal. */
const MAX_REPLAY_LENGTH = 2 * 1024 * 1024;
const ACCESS_REMINDER_LEAD_MILLISECONDS = 60 * 60 * 1000;

/** One page's connection to a Computer's shared terminal. Construction is pure; `open` starts the lifetime. */
export function createTerminalStore(application: ClaytonApplication, computerId: string): TerminalStore {
    let lifetime: AbortController | null = null;
    let connection: ViewerConnection | null = null;
    let sink: TerminalSink | null = null;
    // What the sink must show if it binds later: the latest snapshot plus everything written since.
    let screen: { size: TerminalSize; data: string | null } = { size: DEFAULT_SIZE, data: "" };
    let viewport: TerminalSize | null = null;
    let access: DeviceAccess | null = null;
    let key: TerminalKey | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reminderTimer: ReturnType<typeof setTimeout> | null = null;

    return createStore<TerminalState>()((set, get) => {
        const setPhase = (phase: TerminalPhase) => set({ phase });

        const closePanel = () => {
            const panel = get().panel;
            if (panel.kind !== "none") {
                panel.store.getState().close();
                set({ panel: { kind: "none" } });
            }
        };

        const clearReminder = () => {
            if (reminderTimer !== null) {
                clearTimeout(reminderTimer);
                reminderTimer = null;
            }
        };

        /** Records the access this page holds and reminds the person an hour before it ends. */
        const holdAccess = (held: DeviceAccess) => {
            access = held;
            clearReminder();
            const remindAt = held.accessExpiresAt - ACCESS_REMINDER_LEAD_MILLISECONDS;
            const ending = remindAt <= Date.now();
            set({ access: { kind: "held", until: held.accessExpiresAt, ending } });
            if (!ending) {
                reminderTimer = setTimeout(() => {
                    reminderTimer = null;
                    set({ access: { kind: "held", until: held.accessExpiresAt, ending: true } });
                }, remindAt - Date.now());
            }
        };

        const endAccess = () => {
            application.deviceAccess.remove(computerId);
            access = null;
            key = null;
            clearReminder();
            closePanel();
            stopConnection();
            set({ access: { kind: "none" } });
            setPhase({ kind: "access-ended" });
        };

        const connect = async (signal: AbortSignal, attempt: number) => {
            if (access === null) {
                return;
            }
            try {
                key ??= await importTerminalKey(access.encryptionSecret, computerId);
                const opened = await connectViewer({
                    api: application.api,
                    origin: application.origin,
                    computerId,
                    deviceCredential: access.deviceCredential,
                    key,
                    size: viewport ?? DEFAULT_SIZE,
                    fileExplorer: true,
                    signal,
                    events: {
                        onHostOffline: () => {
                            const phase = get().phase;
                            setPhase(
                                phase.kind === "live" || phase.kind === "reconnecting"
                                    ? { kind: "reconnecting", attempt }
                                    : { kind: "host-offline" },
                            );
                        },
                        onSnapshot: (snapshot) => {
                            screen = { size: snapshot.size, data: snapshot.data };
                            sink?.reset(snapshot.size, snapshot.data);
                            setPhase({
                                kind: "live",
                                title: snapshot.title,
                                exitCode: null,
                                programStatus: { state: "none" },
                            });
                        },
                        onOutput: (data) => {
                            sink?.write(data);
                            if (screen.data !== null) {
                                screen.data =
                                    screen.data.length + data.length <= MAX_REPLAY_LENGTH ? screen.data + data : null;
                            }
                        },
                        onResized: (size) => {
                            screen.size = size;
                            sink?.resize(size);
                        },
                        onExited: (exitCode) => {
                            const phase = get().phase;
                            if (phase.kind === "live") {
                                setPhase({ ...phase, exitCode });
                            }
                        },
                        onProgramStatus: (programStatus) => {
                            const phase = get().phase;
                            if (phase.kind === "live") {
                                setPhase({ ...phase, programStatus });
                            }
                        },
                        onClosed: (closure) => closed(closure, signal),
                    },
                });
                if (signal.aborted) {
                    opened.close();
                    return;
                }
                connection = opened;
            } catch (error) {
                if (signal.aborted || error instanceof ClaytonCancellationError) {
                    return;
                }
                // The relay refuses an ended device both when issuing a ticket and when admitting the socket.
                if (error instanceof ClaytonError && (error.code === "access_ended" || error.code === "unauthorized")) {
                    endAccess();
                    return;
                }
                scheduleReconnect(signal, attempt + 1);
            }
        };

        const closed = (closure: ViewerClosure, signal: AbortSignal) => {
            connection = null;
            if (signal.aborted) {
                return;
            }
            const phase = get().phase;
            // The host ends sharing after its program exits. Keep the final screen and exit code on the page; the person
            // reconnects explicitly when the terminal is shared again.
            if (phase.kind === "live" && phase.exitCode !== null && closure.kind !== "access-ended") {
                return;
            }
            switch (closure.kind) {
                case "closed":
                    return;
                case "access-ended":
                    endAccess();
                    return;
                case "host-restarted":
                    scheduleReconnect(signal, 0);
                    return;
                case "connection-lost":
                    scheduleReconnect(signal, 1);
                    return;
                case "rejected":
                    setPhase({ kind: "failed", message: "The connection to this terminal could not be verified." });
                    return;
                default:
                    return closure satisfies never;
            }
        };

        const scheduleReconnect = (signal: AbortSignal, attempt: number) => {
            if (attempt > MAX_RECONNECT_ATTEMPTS) {
                setPhase({ kind: "failed", message: "Clayton could not reach this terminal." });
                return;
            }
            if (attempt > 0 || get().phase.kind === "live") {
                setPhase({ kind: "reconnecting", attempt });
            }
            const delay =
                RECONNECT_DELAYS_MILLISECONDS[Math.min(attempt, RECONNECT_DELAYS_MILLISECONDS.length - 1)] ?? 10_000;
            reconnectTimer = setTimeout(() => {
                reconnectTimer = null;
                void connect(signal, attempt);
            }, delay);
        };

        const start = async (signal: AbortSignal) => {
            const grant = parseSharingGrant(application.location.takeFragment());
            const stored = application.deviceAccess.read(computerId);
            if (grant !== null) {
                try {
                    const joined = await application.api.joinDevice(
                        computerId,
                        { ticket: grant.ticket, label: application.deviceLabel },
                        signal,
                    );
                    const joinedAccess = {
                        deviceCredential: joined.deviceCredential,
                        encryptionSecret: grant.encryptionSecret,
                        accessExpiresAt: joined.accessExpiresAt,
                    };
                    application.deviceAccess.write(computerId, joinedAccess);
                    holdAccess(joinedAccess);
                } catch (error) {
                    if (signal.aborted) {
                        return;
                    }
                    if (
                        error instanceof ClaytonApiError &&
                        (error.code === "sharing_link_invalid" || error.code === "not_found")
                    ) {
                        if (stored === null) {
                            setPhase({ kind: "link-invalid" });
                            return;
                        }
                    } else {
                        setPhase({ kind: "failed", message: "Clayton could not open this sharing link." });
                        return;
                    }
                }
            }
            if (access === null) {
                if (stored === null) {
                    setPhase({ kind: "no-access" });
                    return;
                }
                if (stored.accessExpiresAt <= Date.now()) {
                    endAccess();
                    return;
                }
                holdAccess(stored);
            }
            application.deviceAccess.visit(computerId);
            setPhase({ kind: "connecting" });
            await connect(signal, 0);
        };

        function stopConnection() {
            lifetime?.abort();
            lifetime = null;
            if (reconnectTimer !== null) {
                clearTimeout(reconnectTimer);
                reconnectTimer = null;
            }
            connection?.close();
            connection = null;
        }

        const stop = () => {
            stopConnection();
            clearReminder();
            closePanel();
        };

        return {
            computerId,
            phase: { kind: "opening" },
            access: { kind: "none" },
            panel: { kind: "none" },
            composer: { open: application.prefersComposer, confirmation: { kind: "none" } },
            toggleComposer: () => set({ composer: { ...get().composer, open: !get().composer.open } }),
            sendComposed: (text, submit) => {
                if (connection === null || text.length === 0) {
                    return false;
                }
                const input = composeInput(text, { submit, acceptsPaste: sink?.acceptsPaste() ?? false });
                switch (input.kind) {
                    case "send":
                        for (const chunk of input.chunks) {
                            connection.sendInput(chunk);
                        }
                        return true;
                    case "confirm-lines":
                        set({
                            composer: {
                                ...get().composer,
                                confirmation: { kind: "lines", lines: input.lines, submit },
                            },
                        });
                        return false;
                    default:
                        return input satisfies never;
                }
            },
            confirmComposed: () => {
                const { confirmation } = get().composer;
                if (confirmation.kind === "lines") {
                    for (const keys of typeLines(confirmation.lines, confirmation.submit)) {
                        connection?.sendInput(keys);
                    }
                }
                set({ composer: { ...get().composer, confirmation: { kind: "none" } } });
            },
            cancelComposed: () => set({ composer: { ...get().composer, confirmation: { kind: "none" } } }),
            openFiles: () => {
                closePanel();
                if (connection === null) {
                    return;
                }
                const store = createFileExplorerStore(() => connection?.files ?? null, application.clipboard);
                set({ panel: { kind: "files", store } });
                store.getState().open();
            },
            openDevices: () => {
                closePanel();
                const store = createDevicesStore(application, computerId, endAccess);
                set({ panel: { kind: "devices", store } });
                store.getState().load();
            },
            closePanel,
            open: () => {
                stop();
                lifetime = new AbortController();
                void start(lifetime.signal);
            },
            retry: () => {
                stop();
                lifetime = new AbortController();
                setPhase({ kind: "connecting" });
                void connect(lifetime.signal, 0);
            },
            close: stop,
            input: (data) => connection?.sendInput(data),
            viewportSize: (size) => {
                if (viewport?.cols === size.cols && viewport.rows === size.rows) {
                    return;
                }
                viewport = size;
                connection?.resize(size);
            },
            bindSink: (bound) => {
                sink = bound;
                if (screen.data !== null) {
                    bound.reset(screen.size, screen.data);
                } else if (connection !== null && reconnectTimer === null) {
                    const signal = lifetime?.signal;
                    if (signal !== undefined && !signal.aborted) {
                        const previous = connection;
                        connection = null;
                        previous.close();
                        scheduleReconnect(signal, 0);
                    }
                }
                return () => {
                    if (sink === bound) {
                        sink = null;
                    }
                };
            },
        };
    });
}
