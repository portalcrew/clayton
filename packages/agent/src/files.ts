import { ClaytonError, type FileClient, MAX_FILE_BYTES } from "@clayton/client";
import { parseAccess, type TerminalAccess } from "./access.ts";
import { type OpenTerminal, openTerminal } from "./terminal.ts";

/** One entry of a directory on the shared computer. */
export interface FileEntry {
    readonly name: string;
    /** The full path on the computer, to pass to `listFiles`, `downloadFile` or a command in the terminal. */
    readonly path: string;
    readonly kind: "directory" | "file" | "other";
    readonly size: number;
}

const DEFAULT_TIMEOUT_MILLISECONDS = 60_000;
const MAX_TIMEOUT_MILLISECONDS = 600_000;
/** A listing stops here and reports `truncated`; list a subdirectory instead. */
const MAX_LISTED_ENTRIES = 5_000;

interface FileOptions {
    readonly access: TerminalAccess;
    /** How long to wait for the terminal and the transfer: 60 seconds by default, at most 600. */
    readonly timeoutMilliseconds?: number;
    readonly signal?: AbortSignal;
}

/** A directory's entries, with the paths the host resolved. */
export interface DirectoryContents {
    readonly path: string;
    readonly parent: string;
    readonly entries: readonly FileEntry[];
    /** The listing stopped at 5000 entries; list a subdirectory instead. */
    readonly truncated: boolean;
}

/**
 * Lists a directory on the shared computer, directly rather than through the program in the terminal. Without `path`
 * it lists the directory the shared terminal started in. Access is that of the person's operating-system account.
 */
export async function listFiles(options: FileOptions & { readonly path?: string }): Promise<DirectoryContents> {
    return await withFiles(options, (terminal, signal) => listIn(terminal, options.path, signal));
}

/** Reads a file of at most 32 MiB from the shared computer; decode `bytes` with `TextDecoder` for text. */
export async function downloadFile(
    options: FileOptions & { readonly path: string },
): Promise<{ readonly name: string; readonly bytes: Uint8Array }> {
    return await withFiles(options, (terminal, signal) => downloadIn(terminal, options.path, signal));
}

/**
 * Writes a file of at most 32 MiB into a directory on the shared computer and returns its full path. An existing file
 * of the same name is replaced only with `replace: true`; otherwise the upload fails with `file_exists`.
 */
export async function uploadFile(
    options: FileOptions & {
        readonly directory: string;
        readonly name: string;
        readonly bytes: Uint8Array;
        readonly replace?: boolean;
    },
): Promise<string> {
    return await withFiles(options, (terminal, signal) =>
        uploadIn(terminal, options.directory, options.name, options.bytes, signal, options.replace === true),
    );
}

export async function listIn(
    terminal: OpenTerminal,
    path: string | undefined,
    signal: AbortSignal,
): Promise<DirectoryContents> {
    const { files, root } = filesOf(terminal);
    const entries: FileEntry[] = [];
    let listing = await files.list(path ?? root, signal);
    entries.push(...listing.entries);
    while (listing.next !== null && entries.length < MAX_LISTED_ENTRIES) {
        listing = await files.list(listing.path, signal, listing.next);
        entries.push(...listing.entries);
    }
    return {
        path: listing.path,
        parent: listing.parent,
        entries: entries.slice(0, MAX_LISTED_ENTRIES),
        truncated: listing.next !== null || entries.length > MAX_LISTED_ENTRIES,
    };
}

export async function downloadIn(
    terminal: OpenTerminal,
    path: string,
    signal: AbortSignal,
): Promise<{ readonly name: string; readonly bytes: Uint8Array }> {
    return await filesOf(terminal).files.download(path, signal, () => undefined);
}

export async function uploadIn(
    terminal: OpenTerminal,
    directory: string,
    name: string,
    bytes: Uint8Array,
    signal: AbortSignal,
    replace = false,
): Promise<string> {
    if (bytes.byteLength > MAX_FILE_BYTES) {
        throw new ClaytonError("file_too_large", "Files must be 32 MiB or smaller.");
    }
    return await filesOf(terminal).files.upload(directory, name, bytes, signal, () => undefined, { replace });
}

function filesOf(terminal: OpenTerminal): { readonly files: FileClient; readonly root: string } {
    const files = terminal.files();
    const root = files?.root() ?? null;
    if (files === null || root === null) {
        throw new ClaytonError(
            "files_unsupported",
            "This computer's Clayton is too old for files, or the terminal was opened without them.",
        );
    }
    return { files, root };
}

export function transferTimeout(options: { readonly timeoutMilliseconds?: number }): number {
    return Math.min(options.timeoutMilliseconds ?? DEFAULT_TIMEOUT_MILLISECONDS, MAX_TIMEOUT_MILLISECONDS);
}

async function withFiles<T>(
    options: FileOptions,
    use: (terminal: OpenTerminal, signal: AbortSignal) => Promise<T>,
): Promise<T> {
    const access = parseAccess(options.access);
    const timeout = transferTimeout(options);
    const signal = AbortSignal.any([
        AbortSignal.timeout(timeout),
        ...(options.signal === undefined ? [] : [options.signal]),
    ]);
    const terminal = await openTerminal(access, timeout, options.signal, { files: true });
    try {
        return await use(terminal, signal);
    } finally {
        await terminal.close();
    }
}
