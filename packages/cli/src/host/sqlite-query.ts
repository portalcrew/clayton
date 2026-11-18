import { realpath, stat } from "node:fs/promises";
import { Worker } from "node:worker_threads";
import { ClaytonError, type FileRequest, type SqliteRows, sqliteRowsSchema } from "@clayton/client";
import { safeParse } from "valibot";

export async function selectSqlite(request: Extract<FileRequest, { operation: "sqlite-select" }>, signal: AbortSignal) {
    const path = await realpath(request.path);
    if (!(await stat(path)).isFile()) {
        throw new ClaytonError("not_a_file", "Choose a regular SQLite database file.");
    }
    signal.throwIfAborted();
    const source = import.meta.url.endsWith(".ts") ? "./sqlite-reader.ts" : "./sqlite-reader.js";
    const worker = new Worker(new URL(source, import.meta.url), { workerData: { ...request, path } });
    const unavailable = (cause?: unknown) =>
        new ClaytonError("sqlite_unavailable", "The computer could not read this SQLite database.", { cause });
    const result = Promise.withResolvers<SqliteRows>();
    const abort = () => result.reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    worker.once("message", (value: unknown) => {
        const decoded = safeParse(sqliteRowsSchema, value);
        if (decoded.success) {
            result.resolve(decoded.output);
        } else {
            result.reject(unavailable());
        }
    });
    worker.once("error", (error) => result.reject(unavailable(error)));
    worker.once("exit", () => result.reject(unavailable()));
    try {
        if (signal.aborted) {
            abort();
        }
        return await result.promise;
    } finally {
        signal.removeEventListener("abort", abort);
        await worker.terminate();
    }
}
