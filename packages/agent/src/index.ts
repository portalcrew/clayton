import {
    ClaytonError,
    computerIdSchema,
    connectViewer,
    createClaytonApi,
    encryptionSecretSchema,
    importTerminalKey,
    parseSharingGrant,
    secretSchema,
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
export const KEYS = {
    enter: "\r",
    tab: "\t",
    "shift-tab": "\u001b[Z",
    escape: "\u001b",
    backspace: "\u007f",
    up: "\u001b[A",
    down: "\u001b[B",
    right: "\u001b[C",
    left: "\u001b[D",
    "ctrl-c": "\u0003",
    "ctrl-d": "\u0004",
    "ctrl-z": "\u001a",
} as const;
export type Key = keyof typeof KEYS;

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
    const lifetime = new AbortController();
    const signal = AbortSignal.any([
        lifetime.signal,
        AbortSignal.timeout(timeout + 15_000),
        ...optional(options.signal),
    ]);
    const keys = options.keys ?? [];
    for (const key of keys) {
        if (!Object.hasOwn(KEYS, key)) {
            throw new ClaytonError("invalid_key", `Unknown key "${key}". Use one of: ${Object.keys(KEYS).join(", ")}`);
        }
    }
    const input = (options.text ?? "") + keys.map((key) => KEYS[key]).join("");
    const waitText = options.waitFor?.text;
    const settle =
        options.waitFor?.settleMilliseconds ??
        (input.length > 0 && waitText === undefined ? DEFAULT_SETTLE_MILLISECONDS : null);

    const screen = new Terminal({
        cols: FALLBACK_SIZE.cols,
        rows: FALLBACK_SIZE.rows,
        scrollback: 0,
        allowProposedApi: true,
    });
    let title = "";
    let exitCode: number | null = null;
    // Assigned from a callback, so held in an object the compiler does not narrow.
    const opened: { connection: ViewerConnection | null } = { connection: null };
    const changes = new Set<() => void>();
    const written = (data: string) =>
        new Promise<void>((resolve) => {
            screen.write(data, resolve);
        });
    const announce = () => {
        for (const change of changes) {
            change();
        }
    };

    // The person may have just run `clayton share`; its connection can follow the link by a moment. Wait for it.
    let hostOffline = false;
    try {
        const ready = new Promise<void>((resolve, reject) => {
            const fail = (error: ClaytonError) => reject(error);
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
                                    fail(new ClaytonError("access_ended", "This agent no longer has access."));
                                } else if (closure.kind !== "closed") {
                                    fail(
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
                .then((connection) => {
                    opened.connection = connection;
                }, reject);
        });
        await withTimeout(ready, timeout, () =>
            hostOffline
                ? new ClaytonError("host_offline", "The terminal is not shared right now.")
                : new ClaytonError("operation_timed_out", "Timed out waiting for the terminal."),
        );

        if (input.length > 0) {
            opened.connection?.sendInput(input);
        }
        let waited: WaitOutcome = "not-waited";
        if (waitText !== undefined || settle !== null) {
            waited = await new Promise<WaitOutcome>((resolve) => {
                let settleTimer: ReturnType<typeof setTimeout> | null = null;
                const finish = (outcome: WaitOutcome) => {
                    changes.delete(check);
                    clearTimeout(deadline);
                    if (settleTimer !== null) {
                        clearTimeout(settleTimer);
                    }
                    resolve(outcome);
                };
                const restartSettle = () => {
                    if (settle === null) {
                        return;
                    }
                    if (settleTimer !== null) {
                        clearTimeout(settleTimer);
                    }
                    settleTimer = setTimeout(() => finish("output-settled"), settle);
                };
                // Only output after the input counts, so text already on screen does not end the wait early.
                const check = () => {
                    if (waitText !== undefined && readScreen(screen, title).lines.join("\n").includes(waitText)) {
                        finish("text-appeared");
                        return;
                    }
                    if (exitCode !== null) {
                        finish("output-settled");
                        return;
                    }
                    restartSettle();
                };
                const deadline = setTimeout(() => finish("timed-out"), timeout);
                changes.add(check);
                restartSettle();
            });
        }
        await written("");
        return { screen: readScreen(screen, title), waited, exitCode };
    } finally {
        opened.connection?.close();
        lifetime.abort();
        screen.dispose();
    }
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
