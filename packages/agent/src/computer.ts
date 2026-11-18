import {
    ClaytonCancellationError,
    ClaytonError,
    ClaytonTimeoutError,
    connectViewer,
    createClaytonApi,
    importTerminalKey,
    type ManagementReply,
    type ManagementRequest,
    type ManagementState,
    managementRequestSchema,
    type ViewerConnection,
} from "@clayton/client";
import * as v from "valibot";
import { parseLink } from "./link.ts";
import { openSession, type Session } from "./session.ts";

type Opened = Extract<ManagementReply, { kind: "management.opened" }>;

export interface ComputerTerminal extends Session {
    readonly terminalId: string;
}

export interface Computer extends AsyncDisposable {
    readonly list: () => Readonly<{
        profiles: readonly Readonly<ManagementState["profiles"][number]>[];
        terminals: readonly Readonly<ManagementState["terminals"][number]>[];
    }>;
    readonly createTerminal: (profileId: string) => Promise<ComputerTerminal>;
    readonly openTerminal: (terminalId: string) => Promise<ComputerTerminal>;
    /** Disconnects the agent and its terminal views. Running terminals remain on the computer. */
    readonly close: () => Promise<void>;
}

interface Pending {
    readonly resolve: (value: Opened) => void;
    readonly reject: (error: unknown) => void;
}

/** Opens the computer invitation once. Keep this connection open for the duration of the agent's task. */
export async function openComputer(options: {
    readonly link: string;
    readonly label?: string;
    readonly signal?: AbortSignal;
}): Promise<Computer> {
    const link = parseLink(options.link.trim(), "computer");
    const label = options.label ?? "AI agent";
    const api = createClaytonApi(link.origin, fetch);
    const lifetime = new AbortController();
    const signal = options.signal === undefined ? lifetime.signal : AbortSignal.any([options.signal, lifetime.signal]);
    const openingSignal = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
    const joined = await api.joinDevice(link.computerId, { ticket: link.ticket, label }, openingSignal);
    const key = await importTerminalKey(link.encryptionSecret, link.computerId);
    openingSignal.throwIfAborted();

    const ready = Promise.withResolvers<void>();
    let state: ManagementState = { profiles: [], terminals: [] };
    let pending: Pending | null = null;
    const ended = () => {
        const reason = signal.reason;
        const error = reason instanceof ClaytonError ? reason : new ClaytonCancellationError({ cause: reason });
        ready.reject(error);
        pending?.reject(error);
    };
    signal.addEventListener("abort", ended, { once: true });
    const openingTimeout = setTimeout(() => lifetime.abort(new ClaytonTimeoutError("computer connection")), 30_000);
    signal.addEventListener("abort", () => clearTimeout(openingTimeout), { once: true });

    let viewer: ViewerConnection;
    try {
        [viewer] = await Promise.all([
            connectViewer({
                api,
                origin: link.origin,
                computerId: link.computerId,
                deviceCredential: joined.deviceCredential,
                key,
                size: { cols: 80, rows: 24 },
                passive: true,
                followProgramStatus: false,
                signal,
                onManagement: (reply) => {
                    switch (reply.kind) {
                        case "management.state":
                            state = reply.state;
                            ready.resolve();
                            return;
                        case "management.opened":
                            pending?.resolve(reply);
                            return;
                        case "management.error":
                            pending?.reject(new ClaytonError(reply.code, "The computer could not open this terminal."));
                            return;
                        default:
                            return reply satisfies never;
                    }
                },
                events: {
                    onHostOffline: () => undefined,
                    onSnapshot: () => undefined,
                    onOutput: () => undefined,
                    onResized: () => undefined,
                    onExited: () => undefined,
                    onProgramStatus: () => undefined,
                    onClosed: (closure) => {
                        lifetime.abort(
                            closure.kind === "access-ended"
                                ? new ClaytonError("access_ended", "Your access to the computer has ended.")
                                : new ClaytonError("computer_connection_closed", "The computer connection closed."),
                        );
                    },
                },
            }),
            ready.promise,
        ]);
        signal.throwIfAborted();
    } catch (error) {
        lifetime.abort(error);
        throw error;
    } finally {
        clearTimeout(openingTimeout);
    }

    let queue: Promise<unknown> = Promise.resolve();
    const open = (request: ManagementRequest): Promise<ComputerTerminal> => {
        const result = queue.then(async () => {
            signal.throwIfAborted();
            if (!v.safeParse(managementRequestSchema, request).success) {
                throw new ClaytonError(
                    "invalid_terminal_request",
                    "Choose a shell or terminal from the computer list.",
                );
            }
            const reply = Promise.withResolvers<Opened>();
            const timeout = setTimeout(() => lifetime.abort(new ClaytonTimeoutError("opening terminal")), 60_000);
            pending = reply;
            let opened: Opened;
            try {
                viewer.manage(request);
                opened = await reply.promise;
            } finally {
                pending = null;
                clearTimeout(timeout);
            }
            signal.throwIfAborted();
            const joinedTerminal = await api.joinDevice(opened.terminalId, { ticket: opened.ticket, label }, signal);
            const session = await openSession({
                access: {
                    version: 1,
                    origin: link.origin,
                    computerId: opened.terminalId,
                    deviceId: joinedTerminal.deviceId,
                    deviceCredential: joinedTerminal.deviceCredential,
                    accessExpiresAt: Math.min(joined.accessExpiresAt, joinedTerminal.accessExpiresAt),
                    encryptionSecret: opened.encryptionSecret,
                },
                signal,
            });
            return { ...session, terminalId: opened.terminalId };
        });
        queue = result.catch(() => undefined);
        return result;
    };

    const close = async () => {
        lifetime.abort();
        await queue;
    };
    return {
        list: () => state,
        createTerminal: (profileId) => open({ action: "create", profileId }),
        openTerminal: (terminalId) => open({ action: "open", terminalId }),
        close,
        [Symbol.asyncDispose]: close,
    };
}
