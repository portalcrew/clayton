import { ClaytonError } from "@clayton/client";
import { parseAccess, type TerminalAccess } from "./access.ts";
import { type DirectoryContents, downloadIn, listIn, transferTimeout, uploadIn } from "./files.ts";
import { type InteractOptions, type InteractResult, performInteraction, timeoutOf } from "./interaction.ts";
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

/**
 * Opens the terminal once for a sequence of steps, such as driving a program through a long task. If the connection
 * ends, for example because the person restarted Clayton, every later call fails with `connection_lost`; open a new
 * session.
 */
export async function openSession(options: {
    readonly access: TerminalAccess;
    /** How long to wait for the terminal to open: 30 seconds by default, at most 600. */
    readonly timeoutMilliseconds?: number;
    /** Aborting it cancels the opening and ends the session. */
    readonly signal?: AbortSignal;
}): Promise<Session> {
    const access = parseAccess(options.access);
    const terminal = await openTerminal(access, timeoutOf(options), options.signal, { files: true, untilClosed: true });
    let queue: Promise<unknown> = Promise.resolve();
    let closed: Promise<void> | null = null;
    const serially = <T>(work: (open: OpenTerminal) => Promise<T>): Promise<T> => {
        const result = queue.then(() => {
            if (closed !== null) {
                throw new ClaytonError("session_closed", "This session is closed. Open a new one.");
            }
            const ended = terminal.ended();
            if (ended === "access-ended") {
                throw new ClaytonError("access_ended", "This agent no longer has access.");
            }
            if (ended !== null) {
                throw new ClaytonError(
                    "connection_lost",
                    `The terminal connection ended (${ended}). Open a new session.`,
                );
            }
            return work(terminal);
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
        interact: (interaction = {}) => serially((open) => performInteraction(open, interaction)),
        listFiles: (transfer = {}) => serially((open) => listIn(open, transfer.path, signalFor(transfer))),
        downloadFile: (transfer) => serially((open) => downloadIn(open, transfer.path, signalFor(transfer))),
        uploadFile: (transfer) =>
            serially((open) => uploadIn(open, transfer.directory, transfer.name, transfer.bytes, signalFor(transfer))),
        close,
        [Symbol.asyncDispose]: close,
    };
}
