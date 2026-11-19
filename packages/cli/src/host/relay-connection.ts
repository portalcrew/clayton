import {
    apiPaths,
    closeCodes,
    decodeFrame,
    HEARTBEAT_INTERVAL_MILLISECONDS,
    HEARTBEAT_REQUEST,
    HEARTBEAT_RESPONSE,
    HEARTBEAT_TIMEOUT_MILLISECONDS,
    type HostToRelayFrame,
    type RelayToHostFrame,
    relayToHostFrameSchema,
    webSocketUrl,
} from "@clayton/client";
import WebSocket from "ws";

const RECONNECT_DELAYS_MILLISECONDS = [500, 1_000, 2_000, 5_000, 10_000] as const;
const CONNECT_TIMEOUT_MILLISECONDS = 15_000;
/** A viewer that cannot keep up must not grow the host's memory without bound. */
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;

/** Why the host stopped sharing for good. */
export type SharingEnd =
    | { readonly kind: "stopped" }
    | { readonly kind: "revoked" }
    | { readonly kind: "replaced" }
    | { readonly kind: "unauthorized" };

type DisconnectReason =
    | { readonly kind: "connect_timeout" | "heartbeat_timeout" }
    | { readonly kind: "http_status" | "socket_closed"; readonly code: number }
    | { readonly kind: "socket_error"; readonly code: string };

export type RelayStatus =
    | { readonly kind: "connected" }
    | { readonly kind: "reconnecting"; readonly attempt: number; readonly reason: DisconnectReason };

export function describeRelayRetry(status: Extract<RelayStatus, { kind: "reconnecting" }>): string {
    const { reason } = status;
    return `attempt ${status.attempt}; reason=${reason.kind}${"code" in reason ? ` code=${reason.code}` : ""}`;
}

export interface RelayConnectionOptions {
    readonly relayOrigin: string;
    readonly computerId: string;
    /** Read at every connection attempt, so a reconnection presents the credential after a rotation. */
    readonly computerCredential: () => string;
    readonly onFrame: (frame: RelayToHostFrame) => void;
    readonly onStatus: (status: RelayStatus) => void;
    /** Called when a connection ends, before any reconnection, so channel state can be discarded. */
    readonly onDisconnected: () => void;
    readonly signal: AbortSignal;
}

export interface RelayConnection {
    readonly send: (frame: HostToRelayFrame) => void;
    /** Resolves when sharing ended for good: the signal aborted, or the relay revoked or replaced this host. */
    readonly ended: Promise<SharingEnd>;
}

/** Keeps the host's WebSocket to the relay open, reconnecting with bounded backoff until sharing ends. */
export function connectRelay(options: RelayConnectionOptions): RelayConnection {
    let socket: WebSocket | null = null;
    let finish: (end: SharingEnd) => void = () => undefined;
    const ended = new Promise<SharingEnd>((resolve) => {
        finish = resolve;
    });
    let done = false;
    const stop = (end: SharingEnd) => {
        if (done) {
            return;
        }
        done = true;
        const current = socket;
        current?.close(1000);
        // Do not let a peer that never answers the close handshake keep the process alive.
        setTimeout(() => current?.terminate(), 1_000).unref();
        finish(end);
    };
    options.signal.addEventListener("abort", () => stop({ kind: "stopped" }), { once: true });

    const run = async () => {
        let attempt = 0;
        while (!done) {
            const outcome = await connectOnce();
            options.onDisconnected();
            if (outcome.kind === "final") {
                stop(outcome.end);
                return;
            }
            if (done) {
                return;
            }
            attempt = outcome.kind === "was-connected" ? 1 : attempt + 1;
            options.onStatus({ kind: "reconnecting", attempt, reason: outcome.reason });
            const delay = RECONNECT_DELAYS_MILLISECONDS[Math.min(attempt, RECONNECT_DELAYS_MILLISECONDS.length) - 1];
            await sleep(delay ?? 10_000, options.signal);
        }
    };

    type Outcome =
        | { readonly kind: "final"; readonly end: SharingEnd }
        | { readonly kind: "was-connected"; readonly reason: DisconnectReason }
        | { readonly kind: "failed"; readonly reason: DisconnectReason };

    const connectOnce = () =>
        new Promise<Outcome>((resolve) => {
            const current = new WebSocket(webSocketUrl(options.relayOrigin, apiPaths.host(options.computerId)), {
                headers: { authorization: `Bearer ${options.computerCredential()}` },
                maxPayload: 4 * 1024 * 1024,
            });
            socket = current;
            let connected = false;
            let heartbeat: NodeJS.Timeout | undefined;
            let deadline: NodeJS.Timeout | undefined;
            let reason: DisconnectReason | undefined;
            const terminate = (kind: "connect_timeout" | "heartbeat_timeout") => {
                reason = { kind };
                current.terminate();
            };
            const connectTimer = setTimeout(() => terminate("connect_timeout"), CONNECT_TIMEOUT_MILLISECONDS);
            const cleanUp = () => {
                clearTimeout(connectTimer);
                clearInterval(heartbeat);
                clearTimeout(deadline);
            };
            current.on("unexpected-response", (_request, response) => {
                cleanUp();
                response.resume();
                resolve(
                    response.statusCode === 401 || response.statusCode === 404
                        ? { kind: "final", end: { kind: "unauthorized" } }
                        : { kind: "failed", reason: { kind: "http_status", code: response.statusCode ?? 0 } },
                );
                current.terminate();
            });
            current.on("open", () => {
                connected = true;
                clearTimeout(connectTimer);
                options.onStatus({ kind: "connected" });
                heartbeat = setInterval(() => {
                    current.send(HEARTBEAT_REQUEST);
                    clearTimeout(deadline);
                    deadline = setTimeout(() => terminate("heartbeat_timeout"), HEARTBEAT_TIMEOUT_MILLISECONDS);
                }, HEARTBEAT_INTERVAL_MILLISECONDS);
            });
            current.on("message", (data, isBinary) => {
                if (isBinary) {
                    return;
                }
                const text = data.toString();
                if (text === HEARTBEAT_RESPONSE) {
                    clearTimeout(deadline);
                    return;
                }
                const frame = decodeFrame(relayToHostFrameSchema, text);
                if (frame !== null) {
                    options.onFrame(frame);
                }
            });
            current.on("error", (error) => {
                const code = Reflect.get(error, "code");
                reason ??= {
                    kind: "socket_error",
                    code: typeof code === "string" && /^[A-Z0-9_]{1,40}$/u.test(code) ? code : "UNKNOWN",
                };
            });
            current.on("close", (code) => {
                cleanUp();
                if (code === closeCodes.hostRevoked) {
                    resolve({ kind: "final", end: { kind: "revoked" } });
                } else if (code === closeCodes.hostReplaced) {
                    resolve({ kind: "final", end: { kind: "replaced" } });
                } else {
                    resolve({
                        kind: connected ? "was-connected" : "failed",
                        reason: reason ?? { kind: "socket_closed", code },
                    });
                }
            });
        });

    void run();

    return {
        send: (frame) => {
            if (socket?.readyState !== WebSocket.OPEN) {
                return;
            }
            if (socket.bufferedAmount > MAX_BUFFERED_BYTES && frame.type === "frame") {
                socket.send(
                    JSON.stringify({ type: "channel.reject", channel: frame.channel } satisfies HostToRelayFrame),
                );
                return;
            }
            socket.send(JSON.stringify(frame));
        },
        ended,
    };
}

function sleep(milliseconds: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
        if (signal.aborted) {
            resolve();
            return;
        }
        const finish = () => {
            clearTimeout(timer);
            signal.removeEventListener("abort", finish);
            resolve();
        };
        const timer = setTimeout(finish, milliseconds);
        signal.addEventListener("abort", finish, { once: true });
    });
}
