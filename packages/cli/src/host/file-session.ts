import { createHash, type Hash } from "node:crypto";
import { constants } from "node:fs";
import {
    chmod,
    type FileHandle,
    link,
    lstat,
    open,
    opendir,
    realpath,
    rename,
    rm,
    stat,
    unlink,
} from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import {
    ClaytonError,
    decodeBase64Url,
    encodeBase64Url,
    FILE_CHUNK_BYTES,
    type FileChange,
    type FileEntry,
    type FileResult,
    type FileSystemRequest,
    MAX_FILE_BYTES,
} from "@clayton/client";
import { readFilePage, searchFiles, watchFile } from "./file-queries.ts";
import { selectSqlite } from "./sqlite-query.ts";
import { createSqliteSnapshot } from "./sqlite-snapshot.ts";

type Transfer =
    | { readonly kind: "none" }
    | {
          readonly kind: "upload";
          readonly id: string;
          readonly handle: FileHandle;
          readonly temporary: string;
          readonly destination: string;
          readonly replace: boolean;
          readonly size: number;
          readonly expectedHash: string;
          readonly hash: Hash;
          readonly received: number;
      }
    | {
          readonly kind: "download";
          readonly id: string;
          readonly handle: FileHandle;
          readonly size: number;
          readonly modified: number;
          readonly snapshotDirectory: string | null;
          readonly hash: Hash;
          readonly received: number;
      };

function failure(cause: unknown): FileResult {
    if (cause instanceof ClaytonError) {
        return { kind: "error", code: cause.code, message: cause.message };
    }
    const code = typeof cause === "object" && cause !== null ? Reflect.get(cause, "code") : null;
    if (code === "EEXIST") {
        return {
            kind: "error",
            code: "file_exists",
            message: "A file with this name already exists. Rename your file before uploading.",
        };
    }
    if (code === "ENOENT") {
        return { kind: "error", code: "file_not_found", message: "This file or folder no longer exists." };
    }
    if (code === "EACCES" || code === "EPERM") {
        return {
            kind: "error",
            code: "file_permission_denied",
            message: "The computer's account does not have permission to access this location.",
        };
    }
    return { kind: "error", code: "file_unavailable", message: "The computer could not complete this file operation." };
}
function safeName(name: string) {
    if (
        name === "." ||
        name === ".." ||
        Array.from(name).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ||
        /[/\\:<>"|?*]/u.test(name) ||
        /[. ]$/u.test(name) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(name)
    ) {
        throw new ClaytonError(
            "invalid_file_name",
            "Choose a filename without path separators or reserved characters.",
        );
    }
}

/** One authorized viewer owns one transfer. Only complete, verified uploads acquire the requested name. */
export function createFileSession(cwd: string, onChange?: (event: FileChange) => void) {
    let transfer: Transfer = { kind: "none" };
    let expiry: ReturnType<typeof setTimeout> | null = null;
    const lifetime = new AbortController();
    let tail: Promise<unknown> = Promise.resolve();
    let queued = 0;
    const watchers = new Map<string, () => void>();
    const stopWatching = (id: string) => {
        const watcher = watchers.get(id);
        watchers.delete(id);
        watcher?.();
    };
    const clean = async () => {
        if (expiry !== null) {
            clearTimeout(expiry);
            expiry = null;
        }
        const previous = transfer;
        transfer = { kind: "none" };
        if (previous.kind === "none") {
            return;
        }
        try {
            await previous.handle.close();
        } finally {
            if (previous.kind === "upload") {
                await unlink(previous.temporary).catch((cause: unknown) => {
                    if (typeof cause !== "object" || cause === null || Reflect.get(cause, "code") !== "ENOENT") {
                        throw cause;
                    }
                });
            } else if (previous.snapshotDirectory !== null) {
                await rm(previous.snapshotDirectory, { recursive: true, force: true });
            }
        }
    };
    const startExpiry = () => {
        expiry = setTimeout(() => {
            tail = tail.then(clean, clean).catch(() => undefined);
        }, 120_000);
    };
    const execute = async (request: FileSystemRequest, signal: AbortSignal): Promise<FileResult> => {
        signal.throwIfAborted();
        if (request.operation === "sqlite-select") {
            return await selectSqlite({ ...request, path: resolve(cwd, request.path) }, signal);
        }
        if (request.operation === "search") {
            return await searchFiles(resolve(cwd, request.path), request, signal);
        }
        if (request.operation === "read-tail" || request.operation === "read-range") {
            return await readFilePage(resolve(cwd, request.path), request, signal);
        }
        if (request.operation === "unwatch") {
            stopWatching(request.id);
            return { kind: "accepted" };
        }
        if (request.operation === "watch") {
            if (onChange === undefined || watchers.has(request.id) || watchers.size >= 4) {
                throw new ClaytonError("files_busy", "Close a file subscription before opening another.");
            }
            const close = await watchFile(resolve(cwd, request.path), signal, (state) => {
                if (!watchers.has(request.id) || lifetime.signal.aborted) {
                    return;
                }
                if (state === "ended") {
                    stopWatching(request.id);
                }
                onChange({ kind: "files.changed", id: request.id, state });
            });
            watchers.set(request.id, close);
            return { kind: "accepted" };
        }
        if (request.operation === "cancel") {
            if (transfer.kind !== "none" && transfer.id === request.id) {
                await clean();
            }
            return { kind: "accepted" };
        }
        if (request.operation === "list") {
            if ((request.offset ?? 0) >= 1_000_000) {
                throw new ClaytonError("folder_too_large", "This folder contains too many entries to browse.");
            }
            const path = await realpath(resolve(cwd, request.path || cwd));
            signal.throwIfAborted();
            const folder = await opendir(path);
            const entries: FileEntry[] = [];
            let truncated = false;
            let encodedBytes = 0;
            let seen = 0;
            try {
                for (;;) {
                    signal.throwIfAborted();
                    const entry = await folder.read();
                    if (entry === null) {
                        break;
                    }
                    if (seen++ < (request.offset ?? 0)) {
                        continue;
                    }
                    if (entries.length === 500) {
                        truncated = true;
                        break;
                    }
                    const full = join(path, entry.name);
                    let candidate: FileEntry;
                    try {
                        const metadata = await stat(full);
                        candidate = {
                            name: entry.name,
                            path: full,
                            kind: metadata.isDirectory() ? "directory" : metadata.isFile() ? "file" : "other",
                            size: metadata.size,
                        };
                    } catch {
                        candidate = { name: entry.name, path: full, kind: "other", size: 0 };
                    }
                    encodedBytes += new TextEncoder().encode(JSON.stringify(candidate)).byteLength;
                    if (encodedBytes > 192 * 1024) {
                        truncated = true;
                        break;
                    }
                    entries.push(candidate);
                }
            } finally {
                await folder.close();
            }
            signal.throwIfAborted();
            entries.sort(
                (a, b) =>
                    Number(b.kind === "directory") - Number(a.kind === "directory") || a.name.localeCompare(b.name),
            );
            return {
                kind: "directory",
                path,
                parent: dirname(path),
                entries,
                next: truncated ? (request.offset ?? 0) + entries.length : null,
            };
        }
        if (
            request.operation === "upload" ||
            request.operation === "download" ||
            request.operation === "sqlite-snapshot"
        ) {
            if (transfer.kind !== "none") {
                throw new ClaytonError("files_busy", "Another file transfer is still running.");
            }
            if (request.operation === "upload") {
                safeName(request.name);
                const directory = await realpath(resolve(cwd, request.directory || cwd));
                signal.throwIfAborted();
                const temporary = join(directory, `.clayton-upload-${request.id}.part`);
                const handle = await open(temporary, "wx", 0o600);
                transfer = {
                    kind: "upload",
                    id: request.id,
                    handle,
                    temporary,
                    destination: join(directory, request.name),
                    replace: request.replace === true,
                    size: request.size,
                    expectedHash: request.hash,
                    hash: createHash("sha256"),
                    received: 0,
                };
                startExpiry();
                signal.throwIfAborted();
                return { kind: "accepted" };
            }
            const path = await realpath(resolve(cwd, request.path));
            signal.throwIfAborted();
            const before = await stat(path);
            if (!before.isFile()) {
                throw new ClaytonError("not_a_file", "Choose a regular file to download.");
            }
            if (before.size > MAX_FILE_BYTES) {
                throw new ClaytonError("file_too_large", "Files must be 32 MiB or smaller.");
            }
            signal.throwIfAborted();
            const snapshot = request.operation === "sqlite-snapshot" ? await createSqliteSnapshot(path, signal) : null;
            let handle: FileHandle | undefined;
            try {
                handle = await open(snapshot?.path ?? path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
                const metadata = await handle.stat();
                if (!metadata.isFile() || metadata.size > MAX_FILE_BYTES) {
                    throw new ClaytonError("file_too_large", "Choose a regular file of 32 MiB or smaller.");
                }
                transfer = {
                    kind: "download",
                    id: request.id,
                    handle,
                    size: metadata.size,
                    modified: metadata.mtimeMs,
                    snapshotDirectory: snapshot?.directory ?? null,
                    hash: createHash("sha256"),
                    received: 0,
                };
                startExpiry();
                signal.throwIfAborted();
                return { kind: "file", name: basename(request.path), size: metadata.size };
            } catch (cause) {
                if (transfer.kind === "none") {
                    try {
                        await handle?.close();
                    } finally {
                        if (snapshot !== null) {
                            await rm(snapshot.directory, { recursive: true, force: true });
                        }
                    }
                }
                throw cause;
            }
        }
        const current = transfer;
        if (current.kind === "none" || current.id !== request.id) {
            throw new ClaytonError("transfer_ended", "This transfer ended. Start it again.");
        }
        switch (request.operation) {
            case "write": {
                const bytes = decodeBase64Url(request.data);
                if (
                    current.kind !== "upload" ||
                    request.offset !== current.received ||
                    bytes === null ||
                    bytes.byteLength < 1 ||
                    bytes.byteLength > FILE_CHUNK_BYTES ||
                    current.received + bytes.byteLength > current.size
                ) {
                    throw new ClaytonError("invalid_file_chunk", "The upload contained an invalid chunk.");
                }
                await current.handle.writeFile(bytes, { signal });
                current.hash.update(bytes);
                transfer = { ...current, received: current.received + bytes.byteLength };
                return { kind: "accepted" };
            }
            case "commit": {
                if (
                    current.kind !== "upload" ||
                    current.received !== current.size ||
                    current.hash.digest("hex") !== current.expectedHash
                ) {
                    throw new ClaytonError("file_integrity_failed", "The uploaded file failed verification.");
                }
                signal.throwIfAborted();
                await current.handle.sync();
                signal.throwIfAborted();
                if (current.replace) {
                    await replaceWith(current.temporary, current.destination);
                } else {
                    // link creates the final name atomically and refuses to replace any existing file or symlink.
                    await link(current.temporary, current.destination);
                }
                const path = current.destination;
                await clean();
                return { kind: "saved", path };
            }
            case "read": {
                if (current.kind !== "download" || request.offset !== current.received) {
                    throw new ClaytonError("invalid_file_chunk", "The download contained an invalid chunk request.");
                }
                const bytes = new Uint8Array(Math.min(FILE_CHUNK_BYTES, current.size - current.received));
                let bytesRead = 0;
                while (bytesRead < bytes.length) {
                    signal.throwIfAborted();
                    const part = await current.handle.read(
                        bytes,
                        bytesRead,
                        bytes.length - bytesRead,
                        current.received + bytesRead,
                    );
                    if (part.bytesRead === 0) {
                        throw new ClaytonError("file_changed", "The file changed during download. Try again.");
                    }
                    bytesRead += part.bytesRead;
                }
                current.hash.update(bytes);
                const offset = current.received;
                const received = current.received + bytesRead;
                transfer = { ...current, received };
                const data = encodeBase64Url(bytes);
                if (received === current.size) {
                    const after = await current.handle.stat();
                    if (after.size !== current.size || after.mtimeMs !== current.modified) {
                        throw new ClaytonError("file_changed", "The file changed during download. Try again.");
                    }
                    const hash = current.hash.digest("hex");
                    await clean();
                    return { kind: "chunk", offset, data, hash };
                }
                return { kind: "chunk", offset, data };
            }
            default:
                return request satisfies never;
        }
    };
    return {
        request: (request: FileSystemRequest): Promise<FileResult> => {
            if (queued >= 4) {
                return Promise.resolve({
                    kind: "error",
                    code: "files_busy",
                    message: "Too many file requests are pending.",
                });
            }
            queued += 1;
            const operation = tail.then(async () => {
                try {
                    return await execute(request, AbortSignal.any([lifetime.signal, AbortSignal.timeout(20_000)]));
                } catch (cause) {
                    try {
                        if ("id" in request && transfer.kind !== "none" && transfer.id === request.id) {
                            await clean();
                        }
                    } catch (cleanupCause) {
                        return failure(
                            new ClaytonError(
                                "file_cleanup_failed",
                                "The transfer ended, but its temporary file could not be removed.",
                                { cause: new AggregateError([cause, cleanupCause]) },
                            ),
                        );
                    }
                    return failure(cause);
                } finally {
                    queued -= 1;
                }
            });
            tail = operation.catch(() => undefined);
            return operation;
        },
        close: async () => {
            lifetime.abort();
            await tail;
            for (const id of watchers.keys()) {
                stopWatching(id);
            }
            await clean();
        },
    };
}

/**
 * Moves a verified upload over `destination` in one step. Only a regular file, or no file, may be replaced; the
 * replacement keeps the permissions of the file it replaces, such as a script's execute bits.
 */
async function replaceWith(temporary: string, destination: string): Promise<void> {
    const existing = await lstat(destination).catch((cause: unknown) => {
        if (typeof cause === "object" && cause !== null && Reflect.get(cause, "code") === "ENOENT") {
            return null;
        }
        throw cause;
    });
    if (existing !== null) {
        if (!existing.isFile()) {
            throw new ClaytonError("not_a_file", "Only a regular file can be replaced.");
        }
        await chmod(temporary, existing.mode & 0o7777);
    }
    await rename(temporary, destination);
}
