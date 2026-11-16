import { ClaytonError, type FileClient, MAX_FILE_BYTES } from "@clayton/client";
import { parseAccess, type TerminalAccess } from "./access.ts";
import { openTerminal } from "./terminal.ts";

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

/**
 * Lists a directory on the shared computer, directly rather than through the program in the terminal. Without `path`
 * it lists the directory the shared terminal started in. Access is that of the person's operating-system account.
 */
export async function listFiles(options: FileOptions & { readonly path?: string }): Promise<{
    readonly path: string;
    readonly parent: string;
    readonly entries: readonly FileEntry[];
    readonly truncated: boolean;
}> {
    return await withFiles(options, async (files, root, signal) => {
        const entries: FileEntry[] = [];
        let listing = await files.list(options.path ?? root, signal);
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
    });
}

/** Reads a file of at most 32 MiB from the shared computer; decode `bytes` with `TextDecoder` for text. */
export async function downloadFile(
    options: FileOptions & { readonly path: string },
): Promise<{ readonly name: string; readonly bytes: Uint8Array }> {
    return await withFiles(options, (files, _root, signal) => files.download(options.path, signal, () => undefined));
}

/**
 * Writes a new file of at most 32 MiB into a directory on the shared computer and returns its full path. It never
 * replaces an existing file: choose another name when one exists.
 */
export async function uploadFile(
    options: FileOptions & { readonly directory: string; readonly name: string; readonly bytes: Uint8Array },
): Promise<string> {
    if (options.bytes.byteLength > MAX_FILE_BYTES) {
        throw new ClaytonError("file_too_large", "Files must be 32 MiB or smaller.");
    }
    return await withFiles(options, (files, _root, signal) =>
        files.upload(options.directory, options.name, options.bytes, signal, () => undefined),
    );
}

async function withFiles<T>(
    options: FileOptions,
    use: (files: FileClient, root: string, signal: AbortSignal) => Promise<T>,
): Promise<T> {
    const access = parseAccess(options.access);
    const timeout = Math.min(options.timeoutMilliseconds ?? DEFAULT_TIMEOUT_MILLISECONDS, MAX_TIMEOUT_MILLISECONDS);
    const signal = AbortSignal.any([
        AbortSignal.timeout(timeout),
        ...(options.signal === undefined ? [] : [options.signal]),
    ]);
    const terminal = await openTerminal(access, timeout, options.signal, { files: true });
    try {
        const files = terminal.files();
        const root = files?.root() ?? null;
        if (files === null || root === null) {
            throw new ClaytonError(
                "files_unsupported",
                "This computer's Clayton is too old for files. Ask the person to update it.",
            );
        }
        return await use(files, root, signal);
    } finally {
        await terminal.close();
    }
}
