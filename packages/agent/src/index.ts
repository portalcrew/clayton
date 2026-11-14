import {
    ClaytonError,
    computerIdSchema,
    connectViewer,
    createClaytonApi,
    encryptionSecretSchema,
    importTerminalKey,
    parseSharingGrant,
    secretSchema,
    TERMINAL_KEYS,
    type TerminalKeyName,
    type TerminalSize,
    type ViewerConnection,
} from "@clayton/client";
import xtermHeadless from "@xterm/headless";
import * as v from "valibot";

// The package is CommonJS without statically detectable named exports; the default import is the module.
const { Terminal } = xtermHeadless;

/**
 * What an agent keeps after joining: everything needed to use the terminal again. It is a secret, like the link it
 * came from. Store it privately; never print, log, commit or forward it.
 */
const terminalAccessSchema = v.object({
    version: v.literal(1),
    origin: v.pipe(v.string(), v.url()),
    computerId: computerIdSchema,
    deviceId: computerIdSchema,
    deviceCredential: secretSchema("deviceCredential"),
    encryptionSecret: encryptionSecretSchema,
    accessExpiresAt: v.pipe(v.number(), v.integer()),
});
export type TerminalAccess = v.InferOutput<typeof terminalAccessSchema>;

/** The visible screen, one string per row with trailing spaces removed. */
export interface TerminalScreen {
    readonly title: string;
    readonly cols: number;
    readonly rows: number;
    readonly cursor: { readonly row: number; readonly col: number };
    readonly lines: readonly string[];
}

/** Keys an agent can press besides typing text. */
export type Key = TerminalKeyName;

/** Why `interact` returned: what it waited for happened, it timed out, or it did not wait. */
export type WaitOutcome = "text-appeared" | "output-settled" | "timed-out" | "not-waited";

export interface InteractResult {
    readonly screen: TerminalScreen;
    readonly waited: WaitOutcome;
    /** The shared program's exit code once it has exited, otherwise null. */
    readonly exitCode: number | null;
}

const DEFAULT_TIMEOUT_MILLISECONDS = 30_000;
const DEFAULT_SETTLE_MILLISECONDS = 1_000;
const MAX_TIMEOUT_MILLISECONDS = 120_000;
/** Only hosts that predate observers use this; current hosts keep the size the people chose. */
const FALLBACK_SIZE: TerminalSize = { cols: 120, rows: 40 };

/**
 * Joins a shared terminal with a one-time sharing link and returns the access to keep. The link's fragment holds the
 * encryption secret; only the one-time ticket is sent to Clayton.
 */
export async function joinTerminal(options: {
    readonly link: string;
    /** How the device list shows this agent, such as "Codex agent · Linux". */
    readonly label?: string;
    readonly signal?: AbortSignal;
}): Promise<TerminalAccess> {
    const signal = options.signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT_MILLISECONDS);
    const link = parseLink(options.link);
    const api = createClaytonApi(link.origin, fetch);
    const joined = await api.joinDevice(
        link.computerId,
        { ticket: link.ticket, label: options.label ?? "AI agent" },
        signal,
    );
    return {
        version: 1,
        origin: link.origin,
        computerId: link.computerId,
        deviceId: joined.deviceId,
        deviceCredential: joined.deviceCredential,
        encryptionSecret: link.encryptionSecret,
        accessExpiresAt: joined.accessExpiresAt,
    };
}

/**
 * Opens the terminal, optionally types `text` and presses `keys`, waits, and returns the screen. With input it waits
 * by default until output settles for a second; `waitFor.text` waits until that text is on screen after the input.
 * It never changes the terminal's size: it reads at the size the people using the terminal chose.
 */
export async function interact(options: {
    readonly access: TerminalAccess;
    readonly text?: string;
    readonly keys?: readonly Key[];
    readonly waitFor?: { readonly text?: string; readonly settleMilliseconds?: number };
    readonly timeoutMilliseconds?: number;
    readonly signal?: AbortSignal;
}): Promise<InteractResult> {
    const access = parseAccess(options.access);
    const timeout = Math.min(options.timeoutMilliseconds ?? DEFAULT_TIMEOUT_MILLISECONDS, MAX_TIMEOUT_MILLISECONDS);
    const input = (options.text ?? "") + keySequences(options.keys ?? []);
    const waitText = options.waitFor?.text;
    const settle =
        options.waitFor?.settleMilliseconds ??
        (input.length > 0 && waitText === undefined ? DEFAULT_SETTLE_MILLISECONDS : null);

    const terminal = await openTerminal(access, timeout, options.signal);
    try {
        if (input.length > 0) {
            terminal.sendInput(input);
        }
        const waited =
            waitText === undefined && settle === null
                ? "not-waited"
                : await waitForOutput(terminal, { text: waitText, settle, timeout });
        return { screen: await terminal.read(), waited, exitCode: terminal.exitCode() };
    } finally {
        terminal.close();
    }
}

function keySequences(keys: readonly Key[]): string {
    return keys
        .map((key) => {
            if (!Object.hasOwn(TERMINAL_KEYS, key)) {
                throw new ClaytonError(
                    "invalid_key",
                    `Unknown key "${key}". Use one of: ${Object.keys(TERMINAL_KEYS).join(", ")}`,
                );
            }
            return TERMINAL_KEYS[key];
        })
        .join("");
}

/** A terminal this helper has open: its rendered screen, and the program's output as it arrives. */
interface OpenTerminal {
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
async function openTerminal(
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

/**
 * Resolves when `text` is on screen, when output has been quiet for `settle` milliseconds or the program exited, or
 * when the timeout passes. Only output after the call counts, so text already on screen does not end it early.
 */
function waitForOutput(
    terminal: OpenTerminal,
    wait: { readonly text: string | undefined; readonly settle: number | null; readonly timeout: number },
): Promise<WaitOutcome> {
    return new Promise((resolve) => {
        let settleTimer: ReturnType<typeof setTimeout> | null = null;
        const restartSettle = () => {
            if (wait.settle === null) {
                return;
            }
            if (settleTimer !== null) {
                clearTimeout(settleTimer);
            }
            settleTimer = setTimeout(() => finish("output-settled"), wait.settle);
        };
        const stop = terminal.onChange(() => {
            void terminal.read().then((screen) => {
                if (wait.text !== undefined && screen.lines.join("\n").includes(wait.text)) {
                    finish("text-appeared");
                } else if (terminal.exitCode() !== null) {
                    finish("output-settled");
                } else {
                    restartSettle();
                }
            });
        });
        const deadline = setTimeout(() => finish("timed-out"), wait.timeout);
        let finished = false;
        function finish(outcome: WaitOutcome) {
            if (finished) {
                return;
            }
            finished = true;
            stop();
            clearTimeout(deadline);
            if (settleTimer !== null) {
                clearTimeout(settleTimer);
            }
            resolve(outcome);
        }
        restartSettle();
    });
}

/** Ends this agent's access. The people using the terminal see it leave the device list. */
export async function leaveTerminal(options: {
    readonly access: TerminalAccess;
    readonly signal?: AbortSignal;
}): Promise<void> {
    const access = parseAccess(options.access);
    await createClaytonApi(access.origin, fetch).endDevice(
        access.computerId,
        access.deviceCredential,
        access.deviceId,
        options.signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT_MILLISECONDS),
    );
}

function readScreen(screen: InstanceType<typeof Terminal>, title: string): TerminalScreen {
    const buffer = screen.buffer.active;
    const lines: string[] = [];
    for (let row = 0; row < screen.rows; row += 1) {
        lines.push(buffer.getLine(buffer.viewportY + row)?.translateToString(true) ?? "");
    }
    return {
        title,
        cols: screen.cols,
        rows: screen.rows,
        cursor: { row: buffer.cursorY, col: buffer.cursorX },
        lines,
    };
}

function parseLink(value: string): {
    readonly origin: string;
    readonly computerId: string;
    readonly ticket: string;
    readonly encryptionSecret: string;
} {
    let url: URL;
    try {
        url = new URL(value);
    } catch (cause) {
        throw new ClaytonError("invalid_link", "The sharing link is not a URL.", { cause });
    }
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
        throw new ClaytonError("invalid_link", "A sharing link must use https.");
    }
    if (url.username !== "" || url.password !== "") {
        throw new ClaytonError("invalid_link", "A sharing link never contains credentials.");
    }
    const match = /^\/terminal\/([^/]+)$/u.exec(url.pathname);
    const computerId = v.safeParse(computerIdSchema, decodeURIComponent(match?.[1] ?? ""));
    const grant = parseSharingGrant(url.hash);
    if (!computerId.success || grant === null) {
        throw new ClaytonError("invalid_link", "This is not a Clayton sharing link.");
    }
    return {
        origin: url.origin,
        computerId: computerId.output,
        ticket: grant.ticket,
        encryptionSecret: grant.encryptionSecret,
    };
}

function parseAccess(value: unknown): TerminalAccess {
    const parsed = v.safeParse(terminalAccessSchema, value);
    if (!parsed.success) {
        throw new ClaytonError("invalid_access", "The access object is not one joinTerminal returned.");
    }
    return parsed.output;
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
