import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { join } from "node:path";
import {
    ClaytonError,
    encodeBase64Url,
    FILE_CHUNK_BYTES,
    type FileRequest,
    type FileResult,
    type FileSearchEntry,
} from "@clayton/client";

type Search = Extract<FileRequest, { operation: "search" }>;
const scanLimit = 4000;

export async function searchFiles(root: string, query: Search, signal: AbortSignal): Promise<FileResult> {
    const entries: FileSearchEntry[] = [];
    let scannedRoot: string;
    try {
        scannedRoot = await realpath(root);
    } catch (error) {
        if (typeof error === "object" && error !== null && Reflect.get(error, "code") === "ENOENT") {
            return { kind: "search-results", entries: [], truncated: false };
        }
        throw error;
    }
    let remaining = scanLimit;
    const scan = async (directory: string, parent: readonly string[]): Promise<void> => {
        const folder = await opendir(directory);
        try {
            while (remaining > 0) {
                signal.throwIfAborted();
                const entry = await folder.read();
                if (entry === null) {
                    break;
                }
                remaining -= 1;
                const target = join(directory, entry.name);
                const parts = [...parent, entry.name];
                if (
                    entry.isDirectory() &&
                    parts.length <= query.depth &&
                    entry.name.length <= 255 &&
                    !/[\\/\0:]/u.test(entry.name)
                ) {
                    const directoryPath = await realpath(target).catch(() => null);
                    if (directoryPath === target) {
                        await scan(directoryPath, parts).catch(() => signal.throwIfAborted());
                    }
                } else if (
                    entry.isFile() &&
                    entry.name.length <= 255 &&
                    entry.name.startsWith(query.prefix ?? "") &&
                    entry.name.endsWith(query.suffix ?? "")
                ) {
                    const metadata = await lstat(target).catch(() => null);
                    if (metadata?.isFile()) {
                        entries.push({ path: target, name: entry.name, modified: metadata.mtimeMs });
                    }
                }
            }
        } finally {
            await folder.close();
        }
    };
    await scan(scannedRoot, []);
    signal.throwIfAborted();
    entries.sort((a, b) => b.modified - a.modified || a.path.localeCompare(b.path));
    const results: FileSearchEntry[] = [];
    let bytes = 0;
    for (const entry of entries.slice(0, 200)) {
        bytes += Buffer.byteLength(JSON.stringify(entry));
        if (bytes > FILE_CHUNK_BYTES) {
            break;
        }
        results.push(entry);
    }
    return { kind: "search-results", entries: results, truncated: remaining === 0 || results.length < entries.length };
}

export async function readFileTail(
    path: string,
    request: Extract<FileRequest, { operation: "read-tail" }>,
    signal: AbortSignal,
): Promise<FileResult> {
    const file = await realpath(path);
    if (!(await lstat(file)).isFile()) {
        throw new ClaytonError("not_a_file", "Choose a regular file.");
    }
    signal.throwIfAborted();
    const handle = await open(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0));
    try {
        const metadata = await handle.stat();
        if (!metadata.isFile()) {
            throw new ClaytonError("not_a_file", "Choose a regular file.");
        }
        const end = Math.min(request.before ?? metadata.size, metadata.size);
        const from = Math.max(0, end - FILE_CHUNK_BYTES);
        const align = request.lineAligned === true && from > 0;
        const start = align ? from - 1 : from;
        const bytes = Buffer.alloc(end - start);
        const { bytesRead } = await handle.read(bytes, 0, bytes.length, start);
        signal.throwIfAborted();
        // Begin on a record boundary and let the preceding page end at that same byte.
        const firstNewline = align ? bytes.subarray(0, bytesRead).indexOf(10) : -1;
        if (align && firstNewline < 0) {
            return { kind: "tail-page", offset: from, data: "" };
        }
        const first = firstNewline + 1;
        return {
            kind: "tail-page",
            offset: start + first,
            data: encodeBase64Url(bytes.subarray(first, bytesRead)),
        };
    } finally {
        await handle.close();
    }
}
