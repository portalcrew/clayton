import { existsSync } from "node:fs";
import { ClaytonError, type FileRequest, type SqliteHistoryResult, sqliteHistoryResultSchema } from "@clayton/client";
import { safeParse } from "valibot";
import { runSqliteWorker } from "./sqlite-query.ts";

const source = new URL(
    import.meta.url.endsWith(".ts") ? "../../dist/sqlite-history-reader.js" : "./sqlite-history-reader.js",
    import.meta.url,
);

export function canReadSqliteHistory(): boolean {
    return existsSync(source);
}

export async function readSqliteHistory(
    request: Extract<FileRequest, { operation: "sqlite-history" }>,
    signal: AbortSignal,
): Promise<SqliteHistoryResult> {
    signal.throwIfAborted();
    if (!canReadSqliteHistory()) {
        throw new ClaytonError("files_unsupported", "This Clayton CLI does not include the SQLite history reader.");
    }
    return runSqliteWorker(source, request, signal, (input) => {
        const result = safeParse(sqliteHistoryResultSchema, input);
        return result.success ? result.output : null;
    });
}
