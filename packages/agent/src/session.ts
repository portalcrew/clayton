import { ClaytonError } from "@clayton/client";
import { parseAccess, type TerminalAccess } from "./access.ts";
import { type DirectoryContents, downloadIn, listIn, transferTimeout, uploadIn } from "./files.ts";
import {
    connectionEndedError,
    type InteractOptions,
    type InteractResult,
    performInteraction,
    timeoutOf,
} from "./interaction.ts";
import { type OpenTerminal, openTerminal } from "./terminal.ts";

/** Per-call options for files in a session. */
interface TransferOptions {
    /** How long the transfer may take: 60 seconds by default, at most 600. */
    readonly timeoutMilliseconds?: number;
    readonly signal?: AbortSignal;
}

/**
 * One open connection to the terminal for many steps: reading, typing, waiting and files, without joining the
 * terminal again for each. Calls run one at a time, in the order made. Close it when done; `await using` does that.
 */
export interface Session extends AsyncDisposable {
    readonly interact: (options?: InteractOptions) => Promise<InteractResult>;
    readonly listFiles: (options?: TransferOptions & { readonly path?: string }) => Promise<DirectoryContents>;
    readonly downloadFile: (
        options: TransferOptions & { readonly path: string },
    ) => Promise<{ readonly name: string; readonly bytes: Uint8Array }>;
    readonly uploadFile: (
        options: TransferOptions & { readonly directory: string; readonly name: string; readonly bytes: Uint8Array },
    ) => Promise<string>;
    /** Sends what is still queued, then closes the connection. Closing again does nothing. */
    readonly close: () => Promise<void>;
}

/** Connections that end for these reasons are not reopened: the agent closed it, or its access ended. */
const FINAL_ENDINGS = new Set(["closed", "access-ended"]);

/**
 * Opens the terminal once for a sequence of steps, such as driving a program through a long task. When the connection
 * drops, for example on a network failure or because the person restarted Clayton, the session opens it again and
 * carries on, including in the middle of a wait. When access has ended, calls fail with `access_ended`.
 */
export async function openSession(options: {
    readonly access: TerminalAccess;
    /** How long to wait for the terminal to open, now and after a drop: 30 seconds by default, at most 600. */
    readonly timeoutMilliseconds?: number;
    /** Aborting it cancels the opening and ends the session. */
    readonly signal?: AbortSignal;
}): Promise<Session> {
    const access = parseAccess(options.access);
    const open = () => openTerminal(access, timeoutOf(options), options.signal, { files: true, untilClosed: true });
    let terminal = await open();
    let queue: Promise<unknown> = Promise.resolve();
    let closed: Promise<void> | null = null;
    const reopen = async (reason: string): Promise<OpenTerminal | null> => {
        if (FINAL_ENDINGS.has(reason) || closed !== null) {
            return null;
        }
        await terminal.close().catch(() => undefined);
        terminal = await open();
        return terminal;
    };
    const live = async (): Promise<OpenTerminal> => {
        const ended = terminal.ended();
        if (ended === null) {
            return terminal;
        }
        const reopened = await reopen(ended);
        if (reopened === null) {
            throw connectionEndedError(ended);
        }
        return reopened;
    };
    const serially = <T>(work: (current: OpenTerminal) => Promise<T>): Promise<T> => {
        const result = queue.then(async () => {
            if (closed !== null) {
                throw new ClaytonError("session_closed", "This session is closed. Open a new one.");
            }
            return await work(await live());
        });
        queue = result.catch(() => undefined);
        return result;
    };
    const signalFor = (transfer: TransferOptions) =>
        AbortSignal.any([
            AbortSignal.timeout(transferTimeout(transfer)),
            ...(transfer.signal === undefined ? [] : [transfer.signal]),
        ]);
    const close = () => {
        closed ??= queue.then(() => terminal.close());
        return closed;
    };
    return {
        interact: (interaction = {}) =>
            serially(() => performInteraction({ current: () => terminal, reopen }, interaction)),
        listFiles: (transfer = {}) => serially((current) => listIn(current, transfer.path, signalFor(transfer))),
        downloadFile: (transfer) => serially((current) => downloadIn(current, transfer.path, signalFor(transfer))),
        uploadFile: (transfer) =>
            serially((current) =>
                uploadIn(current, transfer.directory, transfer.name, transfer.bytes, signalFor(transfer)),
            ),
        close,
        [Symbol.asyncDispose]: close,
    };
}
