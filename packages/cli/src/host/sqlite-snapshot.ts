import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaytonError, MAX_FILE_BYTES } from "@clayton/client";

export async function createSqliteSnapshot(source: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const { backup, DatabaseSync } = await import("node:sqlite");
    const directory = await mkdtemp(join(tmpdir(), "clayton-sqlite-"));
    const path = join(directory, "snapshot.sqlite");
    try {
        const database = new DatabaseSync(source, { readOnly: true, allowExtension: false });
        try {
            database.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN");
            // A read transaction pins the page count and the committed WAL view for the backup.
            const count = database.prepare("PRAGMA page_count").get()?.["page_count"];
            const size = database.prepare("PRAGMA page_size").get()?.["page_size"];
            if (typeof count !== "number" || typeof size !== "number" || count * size > MAX_FILE_BYTES) {
                throw new ClaytonError("file_too_large", "SQLite snapshots must be 32 MiB or smaller.");
            }
            signal.throwIfAborted();
            await backup(database, path, { rate: 64, progress: () => signal.throwIfAborted() });
            signal.throwIfAborted();
        } finally {
            database.close();
        }
        return { directory, path };
    } catch (cause) {
        await rm(directory, { recursive: true, force: true });
        signal.throwIfAborted();
        if (cause instanceof ClaytonError) {
            throw cause;
        }
        throw new ClaytonError("sqlite_unavailable", "The computer could not read this SQLite database.", { cause });
    }
}
