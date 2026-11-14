import {
    ClaytonError,
    connectViewer,
    createClaytonApi,
    importTerminalKey,
    type TerminalSize,
    type ViewerConnection,
} from "@clayton/client";
import xtermHeadless from "@xterm/headless";
import type { TerminalAccess } from "./access.ts";

// The package is CommonJS without statically detectable named exports; the default import is the module.
const { Terminal } = xtermHeadless;

/** Only hosts that predate observers use this; current hosts keep the size the people chose. */
const FALLBACK_SIZE: TerminalSize = { cols: 120, rows: 40 };

/** The visible screen, one string per row with trailing spaces removed. */
export interface TerminalScreen {
    readonly title: string;
    readonly cols: number;
    readonly rows: number;
    readonly cursor: { readonly row: number; readonly col: number };
    readonly lines: readonly string[];
}

/** A terminal this helper has open: its rendered screen, and the program's output as it arrives. */
export interface OpenTerminal {
    readonly read: () => Promise<TerminalScreen>;
    readonly sendInput: (input: string) => void;
    readonly exitCode: () => number | null;
    /** Calls `listener` after each output is rendered, and when the program exits; returns how to stop. */
    readonly onChange: (listener: () => void) => () => void;
    readonly close: () => void;
}

/**
 * Opens an encrypted channel as an observer and renders the screen from the host's snapshot and later output. The
 * person may have just run `clayton share`, whose connection can follow the link by a moment, so an offline host is
 * awaited until the timeout.
 */
export async function openTerminal(
    access: TerminalAccess,
    timeout: number,
    outer: AbortSignal | undefined,
): Promise<OpenTerminal> {
    const lifetime = new AbortController();
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(timeout + 15_000), ...optional(outer)]);
    const screen = new Terminal({
        cols: FALLBACK_SIZE.cols,
        rows: FALLBACK_SIZE.rows,
        scrollback: 0,
        allowProposedApi: true,
    });
    const listeners = new Set<() => void>();
    const announce = () => {
        for (const listener of listeners) {
            listener();
        }
    };
    const written = (data: string) =>
        new Promise<void>((resolve) => {
            screen.write(data, resolve);
        });
    let title = "";
    let exitCode: number | null = null;
    let hostOffline = false;
    let connection: ViewerConnection | null = null;
    const close = () => {
        connection?.close();
        lifetime.abort();
        screen.dispose();
    };

    const ready = new Promise<void>((resolve, reject) => {
        void importTerminalKey(access.encryptionSecret, access.computerId)
            .then((key) =>
                connectViewer({
                    api: createClaytonApi(access.origin, fetch),
                    origin: access.origin,
                    computerId: access.computerId,
                    deviceCredential: access.deviceCredential,
                    key,
                    size: FALLBACK_SIZE,
                    passive: true,
                    signal,
                    events: {
                        onHostOffline: () => {
                            hostOffline = true;
                        },
                        onSnapshot: (snapshot) => {
                            title = snapshot.title;
                            screen.reset();
                            screen.resize(snapshot.size.cols, snapshot.size.rows);
                            void written(snapshot.data).then(() => resolve());
                        },
                        onOutput: (data) => {
                            void written(data).then(announce);
                        },
                        onResized: (size) => screen.resize(size.cols, size.rows),
                        onExited: (code) => {
                            exitCode = code;
                            announce();
                        },
                        onClosed: (closure) => {
                            if (closure.kind === "access-ended") {
                                reject(new ClaytonError("access_ended", "This agent no longer has access."));
                            } else if (closure.kind !== "closed") {
                                reject(
                                    new ClaytonError(
                                        "connection_lost",
                                        `The terminal connection ended (${closure.kind}).`,
                                    ),
                                );
                            }
                            announce();
                        },
                    },
                }),
            )
            .then((opened) => {
                connection = opened;
            }, reject);
    });
    try {
        await withTimeout(ready, timeout, () =>
            hostOffline
                ? new ClaytonError("host_offline", "The terminal is not shared right now.")
                : new ClaytonError("operation_timed_out", "Timed out waiting for the terminal."),
        );
    } catch (error) {
        close();
        throw error;
    }
    return {
        read: async () => {
            await written("");
            return readScreen(screen, title);
        },
        sendInput: (input) => connection?.sendInput(input),
        exitCode: () => exitCode,
        onChange: (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        close,
    };
}

function readScreen(screen: InstanceType<typeof Terminal>, title: string): TerminalScreen {
    const buffer = screen.buffer.active;
    const lines: string[] = [];
    for (let row = 0; row < screen.rows; row += 1) {
        // translateToString only drops never-written cells; spaces a program printed, such as after a prompt, stay.
        lines.push((buffer.getLine(buffer.viewportY + row)?.translateToString(true) ?? "").trimEnd());
    }
    return {
        title,
        cols: screen.cols,
        rows: screen.rows,
        cursor: { row: buffer.cursorY, col: buffer.cursorX },
        lines,
    };
}

function optional(signal: AbortSignal | undefined): AbortSignal[] {
    return signal === undefined ? [] : [signal];
}

async function withTimeout<T>(promise: Promise<T>, milliseconds: number, timedOut: () => ClaytonError): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            promise,
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => reject(timedOut()), milliseconds);
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}
